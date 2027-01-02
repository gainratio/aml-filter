// Pure SQL operations over the SqlDatabase facade — the worker dispatches one
// RPC kind to one function here. Semantics are PORTS of the observed backend
// contract, cited per function. Tested against real in-memory SQLite.

import {
	DuplicateReferenceError,
	InvalidResolutionError,
	NotFoundError,
} from "../errors";
import { readProof, sealProof } from "../proof";
import type {
	CheckOutcome,
	CreateCustomerPayload,
	CustomerPatch,
	CustomerRow,
	FinishedCheck,
	IdDocument,
	MatchEvent,
	MatchEventType,
	MatchTier,
	ResolutionStatus,
	ReviewRow,
	ReviewState,
	TieredMatch,
} from "../types";
import type { SqlDatabase, SqlValue } from "./sqlite";

function nowIso(): string {
	return new Date().toISOString();
}

/** All fields for one append-only match_events row. */
interface MatchEventInput {
	readonly matchId: string | null;
	readonly customerId: string;
	readonly ofacEntityId: string;
	readonly eventType: MatchEventType;
	readonly fromStatus: string | null;
	readonly toStatus: string | null;
	readonly reviewerId: string | null;
	readonly notes: string | null;
	readonly at: string;
}

/** Append one audit event. Lifecycle writes are INSERT-only; explicit customer
 * deletion erases that customer's ledger as part of the privacy boundary. */
function appendEvent(db: SqlDatabase, event: MatchEventInput): void {
	db.exec(
		`INSERT INTO match_events (event_id, match_id, customer_id, ofac_entity_id,
		   event_type, from_status, to_status, reviewer_id, notes, at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		[
			crypto.randomUUID(),
			event.matchId,
			event.customerId,
			event.ofacEntityId,
			event.eventType,
			event.fromStatus,
			event.toStatus,
			event.reviewerId,
			event.notes,
			event.at,
		],
	);
}

function asString(value: SqlValue | undefined): string {
	if (typeof value !== "string") {
		throw new Error(`expected string column, got ${typeof value}`);
	}
	return value;
}

function asNullableString(value: SqlValue | undefined): string | null {
	return typeof value === "string" ? value : null;
}

function asNumber(value: SqlValue | undefined): number {
	if (typeof value !== "number") {
		throw new Error(`expected numeric column, got ${typeof value}`);
	}
	return value;
}

function toCustomerRow(record: Record<string, SqlValue>): CustomerRow {
	return {
		customer_id: asString(record.customer_id),
		customer_reference: asString(record.customer_reference),
		name: asString(record.name),
		country: asNullableString(record.country),
		dob: asNullableString(record.dob),
		onboarding_status: asString(record.onboarding_status),
		kyc_risk_rating: asNullableString(record.kyc_risk_rating),
		id_documents: JSON.parse(asString(record.id_documents)) as IdDocument[],
		onboarded_by: asString(record.onboarded_by),
		screened_at: asNullableString(record.screened_at),
		screened_list_version: readProof(
			asNullableString(record.screened_list_version),
		),
		matches_left_out: asNumber(record.matches_left_out),
		created_at: asString(record.created_at),
		updated_at: asString(record.updated_at),
	};
}

function assertReferenceFree(db: SqlDatabase, reference: string): void {
	const existing = db.selectObjects(
		"SELECT customer_id FROM customers WHERE customer_reference = ?",
		[reference],
	);
	if (existing.length > 0) {
		// Same message shape as customers/service.py:76–78.
		throw new DuplicateReferenceError(
			`customer_reference '${reference}' already exists`,
		);
	}
}

function isUniqueReferenceViolation(error: unknown): boolean {
	return (
		error instanceof Error &&
		error.message.includes(
			"UNIQUE constraint failed: customers.customer_reference",
		)
	);
}

function requireCustomer(db: SqlDatabase, customerId: string): CustomerRow {
	const row = getCustomer(db, customerId);
	if (row === null) {
		throw new NotFoundError(`customer ${customerId} not found`);
	}
	return row;
}

/** Insert a customer; PENDING_REVIEW on create (customers/service.py:108). */
export function createCustomer(
	db: SqlDatabase,
	payload: CreateCustomerPayload,
): CustomerRow {
	assertReferenceFree(db, payload.customer_reference);
	const now = nowIso();
	const customerId = crypto.randomUUID();
	try {
		db.exec(
			`INSERT INTO customers (customer_id, customer_reference, name, country, dob,
			   onboarding_status, kyc_risk_rating, id_documents, onboarded_by, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, 'PENDING_REVIEW', NULL, ?, ?, ?, ?)`,
			[
				customerId,
				payload.customer_reference,
				payload.name,
				payload.country ?? null,
				payload.dob ?? null,
				JSON.stringify(payload.id_documents ?? []),
				payload.onboarded_by ?? "local",
				now,
				now,
			],
		);
	} catch (error) {
		// Check-then-insert race: keep the typed contract even when the SELECT
		// guard missed — same mapping as customers/service.py _persist_customer.
		if (isUniqueReferenceViolation(error)) {
			throw new DuplicateReferenceError(
				`customer_reference '${payload.customer_reference}' already exists`,
			);
		}
		throw error;
	}
	return requireCustomer(db, customerId);
}

/** Insert a validated import batch as one SQLite transaction. */
export function createCustomers(
	db: SqlDatabase,
	payloads: ReadonlyArray<CreateCustomerPayload>,
): CustomerRow[] {
	const created: CustomerRow[] = [];
	db.transaction(() => {
		for (const payload of payloads) created.push(createCustomer(db, payload));
	});
	return created;
}

export function listCustomers(db: SqlDatabase): CustomerRow[] {
	return db
		.selectObjects(
			"SELECT * FROM customers ORDER BY created_at DESC, customer_id DESC",
		)
		.map(toCustomerRow);
}

export function getCustomer(
	db: SqlDatabase,
	customerId: string,
): CustomerRow | null {
	const rows = db.selectObjects(
		"SELECT * FROM customers WHERE customer_id = ?",
		[customerId],
	);
	const first = rows[0];
	return first === undefined ? null : toCustomerRow(first);
}

/** Forget the last check: it was about somebody else, or went by other settings. */
const VOID_CHECK = `UPDATE customers
   SET screened_at = NULL, screened_list_version = NULL, matches_left_out = 0`;

export function updateCustomer(
	db: SqlDatabase,
	customerId: string,
	patch: CustomerPatch,
): CustomerRow {
	const existing = requireCustomer(db, customerId);
	if (
		patch.customer_reference !== undefined &&
		patch.customer_reference !== existing.customer_reference
	) {
		assertReferenceFree(db, patch.customer_reference);
	}
	// The COALESCE patch is intentionally additive — it cannot null-out a set
	// column. Empty name/country strings are normalized to null ("no change").
	const name = blankToNull(patch.name);
	const country = blankToNull(patch.country);
	const identityChanged =
		(name !== null && name !== existing.name) ||
		(country !== null && country !== existing.country);
	db.transaction(() => {
		db.exec(
			`UPDATE customers SET
			   onboarding_status  = COALESCE(?, onboarding_status),
			   kyc_risk_rating    = COALESCE(?, kyc_risk_rating),
			   customer_reference = COALESCE(?, customer_reference),
			   name               = COALESCE(?, name),
			   country            = COALESCE(?, country),
			   updated_at         = ?
			 WHERE customer_id = ?`,
			[
				patch.onboarding_status ?? null,
				patch.kyc_risk_rating ?? null,
				patch.customer_reference ?? null,
				name,
				country,
				nowIso(),
				customerId,
			],
		);
		// A changed name or country is a new identity that was never screened.
		if (identityChanged) {
			db.exec(`${VOID_CHECK} WHERE customer_id = ?`, [customerId]);
		}
	});
	return requireCustomer(db, customerId);
}

/** Trim a patch field; an empty/whitespace string means "no change" (null). */
function blankToNull(value: string | undefined): string | null {
	const trimmed = value?.trim();
	return trimmed ? trimmed : null;
}

/** Erase a customer and everything on record about them, inside a transaction. */
function eraseCustomer(db: SqlDatabase, customerId: string): void {
	// match_events intentionally has no FK because SUPPRESSED events can outlive
	// a match row. Customer deletion is the privacy boundary: erase that audit
	// history (reviewer id/notes included) along with the customer + cascaded
	// matches.
	//
	// The customer goes FIRST, and that order is load-bearing, not cosmetic.
	// match_events is append-only in the database itself (schema v4), and its
	// BEFORE DELETE trigger refuses any delete whose customer still exists. So
	// the trail can only be erased in the wake of the customer it belongs to —
	// which is the guarantee we want, and it means this pair of statements is
	// the only sequence that gets through. Swap the two lines and this throws.
	db.exec("DELETE FROM customers WHERE customer_id = ?", [customerId]);
	db.exec("DELETE FROM match_events WHERE customer_id = ?", [customerId]);
}

export function deleteCustomer(db: SqlDatabase, customerId: string): void {
	requireCustomer(db, customerId);
	db.transaction(() => eraseCustomer(db, customerId));
}

/** True until a person changes the customer or decides about a match of theirs.
 * A check does neither. */
function isUntouched(db: SqlDatabase, customerId: string): boolean {
	return (
		db.selectObjects(
			`SELECT 1 FROM customers
			 WHERE customer_id = ? AND updated_at = created_at
			   AND NOT EXISTS (
			     SELECT 1 FROM match_events
			     WHERE match_events.customer_id = customers.customer_id
			       AND event_type = 'DISPOSITIONED'
			   )`,
			[customerId],
		).length > 0
	);
}

/** Erase those of the customers whom nobody has worked on since they were created,
 * all of them or none. Returns how many that were. */
export function deleteUntouched(
	db: SqlDatabase,
	customerIds: ReadonlyArray<string>,
): number {
	const untouched = customerIds.filter((id) => isUntouched(db, id));
	db.transaction(() => {
		for (const id of untouched) eraseCustomer(db, id);
	});
	return untouched.length;
}

// Mirrors the validation the server applies at api/v1/review.py:148.
const RESOLUTION_PATTERN = /^(FALSE_POSITIVE|TRUE_POSITIVE|RESOLVED)$/;

const REVIEW_SELECT = `
	SELECT m.match_id, m.ofac_entity_id, m.match_score, m.match_tier,
	       m.resolution_status, m.reviewer_id, m.review_notes, m.detected_at,
	       m.reasons, m.explanation, m.sanctioned_name, m.source_list,
	       m.list_version, m.review_state, m.named_as,
	       c.customer_id AS customer_id,
	       c.customer_reference AS customer_reference,
	       c.name AS customer_name
	FROM kyc_matches m
	JOIN customers c ON c.customer_id = m.customer_id`;

/** The same order the engine hands them over in: names that hold every typed word
 * first, then the higher score. */
const CLOSEST_FIRST = "ORDER BY m.named_as IS NULL, m.match_score DESC";

function toReviewRow(record: Record<string, SqlValue>): ReviewRow {
	return {
		match_id: asString(record.match_id),
		ofac_entity_id: asString(record.ofac_entity_id),
		tier: asString(record.match_tier) as MatchTier,
		match_score: asNumber(record.match_score),
		resolution_status: asString(record.resolution_status) as ResolutionStatus,
		reviewer_id: asNullableString(record.reviewer_id),
		review_notes: asNullableString(record.review_notes),
		detected_at: asString(record.detected_at),
		customer_id: asString(record.customer_id),
		customer_reference: asString(record.customer_reference),
		customer_name: asString(record.customer_name),
		sanctioned_name: asString(record.sanctioned_name),
		source_list: asString(record.source_list),
		list_version: asNullableString(record.list_version),
		reasons: JSON.parse(asString(record.reasons)) as ReviewRow["reasons"],
		explanation: asString(record.explanation),
		review_state: asString(record.review_state) as ReviewState,
		named_as: asNullableString(record.named_as),
	};
}

/** What somebody decided about a match. PENDING: nobody has yet. */
interface Decision {
	readonly resolution_status: ResolutionStatus;
	readonly resolved_at: string | null;
	readonly reviewer_id: string | null;
	readonly review_notes: string | null;
}

const UNDECIDED: Decision = {
	resolution_status: "PENDING",
	resolved_at: null,
	reviewer_id: null,
	review_notes: null,
};

/** What the next check needs to know about a match already on record. */
interface StoredMatch extends Decision {
	readonly match_id: string;
	readonly source_list: string;
	readonly material_fingerprint: string | null;
	readonly review_state: ReviewState;
}

/** In place of a fingerprint: nobody has looked at these details, or nobody knows
 * any more what they were. Whatever a check finds next asks for a look. */
const UNSEEN = "";

function isDecided({ resolution_status }: Decision): boolean {
	return resolution_status !== "PENDING";
}

/** A decision in the order the statements below write it. */
function decisionValues(decision: Decision): ReadonlyArray<SqlValue> {
	return [
		decision.resolution_status,
		decision.resolved_at,
		decision.reviewer_id,
		decision.review_notes,
	];
}

/** A customer's matches on record, by entity id. */
function storedMatches(
	db: SqlDatabase,
	customerId: string,
): Map<string, StoredMatch> {
	const rows = db.selectObjects(
		`SELECT match_id, ofac_entity_id, source_list, resolution_status, resolved_at,
		        reviewer_id, review_notes, material_fingerprint, review_state
		 FROM kyc_matches WHERE customer_id = ?`,
		[customerId],
	);
	return new Map(
		rows.map((row) => [
			asString(row.ofac_entity_id),
			{
				match_id: asString(row.match_id),
				source_list: asString(row.source_list),
				resolution_status: asString(row.resolution_status) as ResolutionStatus,
				resolved_at: asNullableString(row.resolved_at),
				reviewer_id: asNullableString(row.reviewer_id),
				review_notes: asNullableString(row.review_notes),
				material_fingerprint: asNullableString(row.material_fingerprint),
				review_state: asString(row.review_state) as ReviewState,
			},
		]),
	);
}

/**
 * The matches on record, with the decisions only their history still has. Earlier
 * versions deleted a decided match when one check did not find it, and took it for
 * a new one when the next check did. Nobody can reopen a match, so one that is
 * open or gone with a decision in its history has lost it that way.
 */
function withDroppedDecisions(
	db: SqlDatabase,
	customerId: string,
	stored: ReadonlyMap<string, StoredMatch>,
): Map<string, StoredMatch> {
	const decisions = db.selectObjects(
		`SELECT ofac_entity_id, to_status, at, reviewer_id, notes FROM match_events
		 WHERE customer_id = ? AND event_type = 'DISPOSITIONED' ORDER BY at, rowid`,
		[customerId],
	);
	const all = new Map(stored);
	for (const decision of decisions) {
		const entityId = asString(decision.ofac_entity_id);
		const match = stored.get(entityId);
		if (match !== undefined && isDecided(match)) continue;
		all.set(entityId, {
			match_id: match?.match_id ?? crypto.randomUUID(),
			source_list: match?.source_list ?? "",
			review_state: match?.review_state ?? "NOT_FOUND",
			resolution_status: asString(decision.to_status) as ResolutionStatus,
			resolved_at: asString(decision.at),
			reviewer_id: asNullableString(decision.reviewer_id),
			review_notes: asNullableString(decision.notes),
			material_fingerprint: UNSEEN,
		});
	}
	return all;
}

/**
 * Where a match stands once a check has found it, and what its history says
 * about that (spec §6). A row from before fingerprints has none to compare with,
 * so it takes the new one without a word.
 */
function whenFound(
	before: StoredMatch | undefined,
	fingerprint: string,
): { readonly state: ReviewState; readonly event: MatchEventType | null } {
	if (before === undefined) return { state: "CURRENT", event: "DETECTED" };
	const seen = before.material_fingerprint;
	if (seen === UNSEEN) return { state: "CHANGED", event: "DETECTED" };
	if (seen !== null && seen !== fingerprint) {
		return { state: "CHANGED", event: "CHANGED" };
	}
	return before.review_state === "NOT_FOUND"
		? { state: "CURRENT", event: "DETECTED" }
		: { state: before.review_state, event: null };
}

/** Store a match a check found. It keeps its id, the day it was first found and
 * whatever somebody decided about it. */
function saveFound(
	db: SqlDatabase,
	customerId: string,
	match: TieredMatch,
	before: StoredMatch | undefined,
	at: string,
): void {
	const { state, event } = whenFound(before, match.material_fingerprint);
	const matchId = before?.match_id ?? crypto.randomUUID();
	const decision = before ?? UNDECIDED;
	db.exec(
		`INSERT INTO kyc_matches (match_id, customer_id, ofac_entity_id, match_score,
		   match_tier, list_version, sanctioned_name, source_list, reasons,
		   explanation, detected_at, material_fingerprint, review_state, named_as,
		   resolution_status, resolved_at, reviewer_id, review_notes)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT (match_id) DO UPDATE SET
		   match_score = excluded.match_score,
		   match_tier = excluded.match_tier,
		   list_version = excluded.list_version,
		   sanctioned_name = excluded.sanctioned_name,
		   source_list = excluded.source_list,
		   reasons = excluded.reasons,
		   explanation = excluded.explanation,
		   material_fingerprint = excluded.material_fingerprint,
		   review_state = excluded.review_state,
		   named_as = excluded.named_as,
		   resolution_status = excluded.resolution_status,
		   resolved_at = excluded.resolved_at,
		   reviewer_id = excluded.reviewer_id,
		   review_notes = excluded.review_notes`,
		[
			matchId,
			customerId,
			match.ofac_entity_id,
			match.score,
			match.tier,
			match.list_version,
			match.sanctioned_name,
			match.source_list,
			JSON.stringify(match.reasons),
			match.explanation,
			at,
			match.material_fingerprint,
			state,
			match.named_as,
			...decisionValues(decision),
		],
	);
	if (event === null) return;
	appendEvent(db, {
		matchId,
		customerId,
		ofacEntityId: match.ofac_entity_id,
		eventType: event,
		fromStatus: before?.resolution_status ?? null,
		toStatus: decision.resolution_status,
		reviewerId: null,
		notes: null,
		at,
	});
}

/** Keep a decided match that is not found any more, with its decision. Changed
 * details nobody looked at stay unseen: if they come back, they ask for a look. */
function keepUnfound(db: SqlDatabase, match: StoredMatch): void {
	db.exec(
		`UPDATE kyc_matches SET review_state = 'NOT_FOUND', material_fingerprint = ?,
		   resolution_status = ?, resolved_at = ?, reviewer_id = ?, review_notes = ?
		 WHERE match_id = ?`,
		[
			match.review_state === "CHANGED" ? UNSEEN : match.material_fingerprint,
			...decisionValues(match),
			match.match_id,
		],
	);
}

/** A searched list no longer has this match. If nobody decided about it, it goes.
 * A decision stays, on the match it was made about. */
function saveLost(
	db: SqlDatabase,
	customerId: string,
	entityId: string,
	lost: StoredMatch,
	at: string,
): void {
	const decided = isDecided(lost);
	if (decided) keepUnfound(db, lost);
	else db.exec("DELETE FROM kyc_matches WHERE match_id = ?", [lost.match_id]);
	appendEvent(db, {
		matchId: decided ? lost.match_id : null,
		customerId,
		ofacEntityId: entityId,
		eventType: "SUPPRESSED",
		fromStatus: lost.resolution_status,
		toStatus: decided ? lost.resolution_status : null,
		reviewerId: null,
		notes: null,
		at,
	});
}

/** What a check reads about a customer, and what every stored check changes. */
const CHECKED_FIELDS = [
	"name",
	"country",
	"dob",
	"screened_at",
	"screened_list_version",
] as const satisfies ReadonlyArray<keyof CustomerRow>;

/** True while a finished check still speaks for the customer as they are `now`. */
function stillHolds(
	db: SqlDatabase,
	check: FinishedCheck,
	now: CustomerRow,
): boolean {
	return (
		CHECKED_FIELDS.every((field) => now[field] === check.customer[field]) &&
		Object.entries(check.settings).every(
			([key, value]) => getSetting(db, key) === value,
		)
	);
}

/** Write what a check found, which lists it went through and how much it left out. */
function saveCheck(
	db: SqlDatabase,
	{ customer, matches, leftOut, searchedLists, listVersion }: FinishedCheck,
): Pick<CheckOutcome, "newHits" | "clearedHits"> {
	const at = nowIso();
	const customerId = customer.customer_id;
	const before = withDroppedDecisions(
		db,
		customerId,
		storedMatches(db, customerId),
	);
	const found = new Set(matches.map((match) => match.ofac_entity_id));
	const lost = [...before].filter(
		([entityId, match]) =>
			!found.has(entityId) &&
			match.review_state !== "NOT_FOUND" &&
			searchedLists.includes(match.source_list),
	);
	for (const match of matches) {
		saveFound(db, customerId, match, before.get(match.ofac_entity_id), at);
	}
	for (const [entityId, match] of lost) {
		saveLost(db, customerId, entityId, match, at);
	}
	// A check that searched no list proves nothing, so it never replaces another.
	if (listVersion !== "" || customer.screened_list_version === null) {
		db.exec(
			`UPDATE customers
			 SET screened_at = ?, screened_list_version = ?, matches_left_out = ?
			 WHERE customer_id = ?`,
			[at, sealProof(listVersion), leftOut, customerId],
		);
	}
	const gone = lost.filter(([, match]) => !isDecided(match)).length;
	return {
		newHits: matches.filter((match) => !before.has(match.ofac_entity_id))
			.length,
		// A match that only made room for a closer one still fits: it comes back once
		// that one is decided.
		clearedHits: Math.max(0, gone - leftOut),
	};
}

/**
 * Store a finished check: the matches it found and the lists it went through, in
 * one step. One that no longer holds changes nothing, so the customer stays due.
 * Null when the customer was deleted meanwhile.
 *
 * A check speaks only for the lists it searched: a match found earlier on any
 * other list stays exactly as it was, because nobody looked there this time. On a
 * searched list, a match that is found again is brought up to date in place, one
 * nobody decided about goes when it is no longer found, and one somebody decided
 * about is never deleted.
 */
export function storeCheck(
	db: SqlDatabase,
	check: FinishedCheck,
): CheckOutcome | null {
	const customerId = check.customer.customer_id;
	return db.transaction(() => {
		const now = getCustomer(db, customerId);
		if (now === null) return null;
		const stored = stillHolds(db, check, now);
		const changes = stored
			? saveCheck(db, check)
			: { newHits: 0, clearedHits: 0 };
		return {
			stored,
			customer: requireCustomer(db, customerId),
			matches: listReviewMatches(db, customerId),
			...changes,
		};
	});
}

/**
 * Every match there is, or every match of one customer, in one answer. Read in
 * portions, a check that runs at the same time moves the rows, and some would be
 * left out.
 */
export function listReviewMatches(
	db: SqlDatabase,
	customerId?: string,
): ReviewRow[] {
	const one = customerId !== undefined;
	return db
		.selectObjects(
			`${REVIEW_SELECT}${one ? " WHERE m.customer_id = ?" : ""} ${CLOSEST_FIRST}`,
			one ? [customerId] : [],
		)
		.map(toReviewRow);
}

function reviewRowById(db: SqlDatabase, matchId: string): ReviewRow {
	const rows = db
		.selectObjects(`${REVIEW_SELECT} WHERE m.match_id = ?`, [matchId])
		.map(toReviewRow);
	const first = rows[0];
	if (first === undefined) {
		throw new NotFoundError(`match ${matchId} not found`);
	}
	return first;
}

/** Record a decision and its entry in the match's history, in one step. It takes
 * the place of the one before, with its own reviewer and note; who decided what
 * before, and why, stays in the history. */
export function resolveMatch(
	db: SqlDatabase,
	matchId: string,
	resolution: string,
	reviewerId?: string,
	notes?: string,
): ReviewRow {
	if (!RESOLUTION_PATTERN.test(resolution)) {
		throw new InvalidResolutionError(
			`invalid resolution_status '${resolution}'`,
		);
	}
	return db.transaction(() => {
		// Read BEFORE the UPDATE so the event records the true prior status.
		const before = reviewRowById(db, matchId);
		const at = nowIso();
		// Deciding about a CHANGED match clears the flag: the reviewer has now looked
		// at the changed facts. A match that is not found any more stays not found.
		db.exec(
			`UPDATE kyc_matches SET
			   resolution_status = ?,
			   resolved_at = ?,
			   reviewer_id = ?,
			   review_notes = ?,
			   review_state = CASE review_state WHEN 'CHANGED' THEN 'CURRENT' ELSE review_state END
			 WHERE match_id = ?`,
			[resolution, at, reviewerId ?? null, notes ?? null, matchId],
		);
		appendEvent(db, {
			matchId,
			customerId: before.customer_id,
			ofacEntityId: before.ofac_entity_id,
			eventType: "DISPOSITIONED",
			fromStatus: before.resolution_status,
			toStatus: resolution,
			reviewerId: reviewerId ?? null,
			notes: notes ?? null,
			at,
		});
		return reviewRowById(db, matchId);
	});
}

/** The append-only audit trail for a match. */
export function getMatchEvents(
	db: SqlDatabase,
	matchId: string,
): ReadonlyArray<MatchEvent> {
	// Earlier versions gave a match a new id at every check, so its history is also
	// looked up by the (customer, entity) pair. If the row is gone, the id is all
	// there is.
	const pair = db.selectObjects(
		"SELECT customer_id, ofac_entity_id FROM kyc_matches WHERE match_id = ?",
		[matchId],
	)[0];
	const rows =
		pair === undefined
			? db.selectObjects(
					"SELECT * FROM match_events WHERE match_id = ? ORDER BY at, rowid",
					[matchId],
				)
			: db.selectObjects(
					`SELECT * FROM match_events
					 WHERE match_id = ? OR (customer_id = ? AND ofac_entity_id = ?)
					 ORDER BY at, rowid`,
					[matchId, asString(pair.customer_id), asString(pair.ofac_entity_id)],
				);
	return rows.map(toMatchEvent);
}

function toMatchEvent(record: Record<string, SqlValue>): MatchEvent {
	return {
		event_id: asString(record.event_id),
		match_id: asNullableString(record.match_id),
		customer_id: asString(record.customer_id),
		ofac_entity_id: asString(record.ofac_entity_id),
		event_type: asString(record.event_type) as MatchEventType,
		from_status: asNullableString(record.from_status),
		to_status: asNullableString(record.to_status),
		reviewer_id: asNullableString(record.reviewer_id),
		notes: asNullableString(record.notes),
		at: asString(record.at),
	};
}

export function getSetting(db: SqlDatabase, key: string): string | null {
	const rows = db.selectObjects("SELECT value FROM settings WHERE key = ?", [
		key,
	]);
	return asNullableString(rows[0]?.value);
}

export function setSetting(db: SqlDatabase, key: string, value: string): void {
	db.exec(
		"INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
		[key, value],
	);
}

/** Save how strict a check is. Nobody has been checked that way yet, so in the
 * same step every customer becomes due. */
export function saveScreeningSettings(
	db: SqlDatabase,
	settings: Readonly<Record<string, string>>,
): void {
	db.transaction(() => {
		for (const [key, value] of Object.entries(settings)) {
			setSetting(db, key, value);
		}
		db.exec(VOID_CHECK);
	});
}

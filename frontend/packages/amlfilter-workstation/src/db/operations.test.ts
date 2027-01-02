import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	DuplicateReferenceError,
	InvalidResolutionError,
	NotFoundError,
} from "../errors";
import type {
	CustomerPatch,
	FinishedCheck,
	ReviewRow,
	TieredMatch,
} from "../types";
import {
	createCustomer,
	createCustomers,
	deleteCustomer,
	deleteUntouched,
	getCustomer,
	getMatchEvents,
	getSetting,
	listCustomers,
	listReviewMatches,
	resolveMatch,
	saveScreeningSettings,
	setSetting,
	storeCheck,
	updateCustomer,
} from "./operations";
import { migrate } from "./schema";
import { openMemoryDatabase, type SqlDatabase } from "./sqlite";

let db: SqlDatabase;

beforeEach(async () => {
	db = await openMemoryDatabase();
	migrate(db);
});

afterEach(() => {
	vi.useRealTimers();
	db.close();
});

describe("createCustomer", () => {
	it("persists the row with PENDING_REVIEW and local defaults", () => {
		const row = createCustomer(db, {
			customer_reference: "REF-001",
			name: "Ivan Fakovich",
			country: "RU",
		});
		// The backend onboarding service inserts PENDING_REVIEW, not the DRAFT
		// column default (customers/service.py:108).
		expect(row.onboarding_status).toBe("PENDING_REVIEW");
		expect(row.onboarded_by).toBe("local");
		expect(row.id_documents).toEqual([]);
		expect(row.kyc_risk_rating).toBeNull();
		expect(row.customer_id).toMatch(/[0-9a-f-]{36}/);
		expect(getCustomer(db, row.customer_id)).toEqual(row);
	});

	it("rejects a duplicate customer_reference with the typed error", () => {
		createCustomer(db, { customer_reference: "REF-001", name: "A" });
		// Mirrors customers/service.py:67–78 (_reject_duplicate_reference).
		expect(() =>
			createCustomer(db, { customer_reference: "REF-001", name: "B" }),
		).toThrow(DuplicateReferenceError);
		expect(listCustomers(db)).toHaveLength(1);
	});

	it("persists and reads back a nullable dob", () => {
		const withDob = createCustomer(db, {
			customer_reference: "REF-DOB",
			name: "Ivan Fakovich",
			dob: "1975-03-02",
		});
		expect(withDob.dob).toBe("1975-03-02");
		expect(getCustomer(db, withDob.customer_id)?.dob).toBe("1975-03-02");

		const withoutDob = createCustomer(db, {
			customer_reference: "REF-NODOB",
			name: "Ann",
		});
		expect(withoutDob.dob).toBeNull();
	});

	it("round-trips id_documents as structured data", () => {
		const docs = [
			{
				doc_type: "PASSPORT",
				number: "X1",
				issuing_country: "RU",
				expiry: null,
			},
		];
		const row = createCustomer(db, {
			customer_reference: "REF-002",
			name: "A",
			id_documents: docs,
		});
		expect(row.id_documents).toEqual(docs);
	});

	it("creates a batch atomically when a later reference is duplicated", () => {
		createCustomer(db, { customer_reference: "EXISTING", name: "Existing" });
		expect(() =>
			createCustomers(db, [
				{ customer_reference: "BATCH-1", name: "One" },
				{ customer_reference: "EXISTING", name: "Collision" },
			]),
		).toThrow(DuplicateReferenceError);
		expect(listCustomers(db).map((row) => row.customer_reference)).toEqual([
			"EXISTING",
		]);
	});
});

describe("updateCustomer / deleteCustomer", () => {
	it("patches status and risk rating, bumping updated_at fields only", () => {
		const row = createCustomer(db, { customer_reference: "R", name: "A" });
		const updated = updateCustomer(db, row.customer_id, {
			onboarding_status: "ACTIVE",
			kyc_risk_rating: "HIGH",
		});
		expect(updated.onboarding_status).toBe("ACTIVE");
		expect(updated.kyc_risk_rating).toBe("HIGH");
		expect(updated.customer_reference).toBe("R");
	});

	it("patches name and country, leaving blank fields unchanged", () => {
		const row = createCustomer(db, {
			customer_reference: "R",
			name: "Old Name",
			country: "US",
		});
		const updated = updateCustomer(db, row.customer_id, {
			name: "New Name",
			country: "",
		});
		// name changed; an empty-string country is "no change" (stays US).
		expect(updated.name).toBe("New Name");
		expect(updated.country).toBe("US");
	});

	it("rejects an update that steals another customer's reference", () => {
		createCustomer(db, { customer_reference: "R1", name: "A" });
		const second = createCustomer(db, { customer_reference: "R2", name: "B" });
		expect(() =>
			updateCustomer(db, second.customer_id, { customer_reference: "R1" }),
		).toThrow(DuplicateReferenceError);
	});

	it("throws NotFoundError for an unknown customer", () => {
		expect(() =>
			updateCustomer(db, "nope", { kyc_risk_rating: "LOW" }),
		).toThrow(NotFoundError);
	});

	it("deleteCustomer removes the row", () => {
		const row = createCustomer(db, { customer_reference: "R", name: "A" });
		deleteCustomer(db, row.customer_id);
		expect(getCustomer(db, row.customer_id)).toBeNull();
	});
});

function makeTiered(overrides: Partial<TieredMatch> = {}): TieredMatch {
	return {
		ofac_entity_id: "DEMO_SDN:0001",
		score: 0.91,
		tier: "STRONG",
		sanctioned_name: "Ivan Fakovich",
		source_list: "DEMO_SDN",
		list_version: "2026-05-01",
		reasons: [
			{
				signal: "name_vector",
				value: 0.91,
				weight: 0.55,
				contribution: 0.5,
				description: "Vector similarity",
			},
		],
		explanation: "Match due to: strong vector similarity",
		material_fingerprint: "fp-default",
		named_as: null,
		...overrides,
	};
}

/** What a check of this customer hands to the store when it begins now. */
function checkOf(
	customerId: string,
	found: Partial<FinishedCheck> = {},
): FinishedCheck {
	const customer = getCustomer(db, customerId);
	if (customer === null) throw new Error("customer missing");
	return {
		customer,
		settings: {},
		matches: [],
		leftOut: 0,
		searchedLists: ["DEMO_SDN"],
		listVersion: "DEMO_SDN@v1",
		...found,
	};
}

/** Check one customer against `searchedLists` (by default the fixtures' own list)
 * and return every match they then have. */
function recheck(
	customerId: string,
	matches: ReadonlyArray<TieredMatch>,
	searchedLists: ReadonlyArray<string> = ["DEMO_SDN"],
): ReadonlyArray<ReviewRow> {
	const check = checkOf(customerId, { matches, searchedLists });
	const outcome = storeCheck(db, check);
	if (outcome === null) throw new Error("customer missing");
	return outcome.matches;
}

describe("storeCheck, first check", () => {
	it("creates rows as PENDING with the customer denormalized (match_tracker.py:127)", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const rows = recheck(customer.customer_id, [makeTiered()]);
		expect(rows).toHaveLength(1);
		const row = rows[0];
		if (row === undefined) throw new Error("row missing");
		expect(row.resolution_status).toBe("PENDING");
		expect(row.tier).toBe("STRONG");
		expect(row.customer_reference).toBe("R");
		expect(row.customer_name).toBe("Ann");
		expect(row.sanctioned_name).toBe("Ivan Fakovich");
		expect(row.reasons[0]?.signal).toBe("name_vector");
	});

	it("deleting the customer cascades its matches", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		recheck(customer.customer_id, [makeTiered()]);
		deleteCustomer(db, customer.customer_id);
		expect(listReviewMatches(db)).toHaveLength(0);
	});

	it("deleting the customer also erases its audit events and reviewer notes", () => {
		const customer = createCustomer(db, {
			customer_reference: "R-PRIVATE",
			name: "Private Person",
		});
		const [match] = recheck(customer.customer_id, [makeTiered()]);
		if (match === undefined) throw new Error("match missing");
		resolveMatch(
			db,
			match.match_id,
			"FALSE_POSITIVE",
			"analyst@example.test",
			"Contains private review context",
		);
		expect(getMatchEvents(db, match.match_id)).not.toHaveLength(0);

		deleteCustomer(db, customer.customer_id);

		expect(
			db.selectObjects("SELECT * FROM match_events WHERE customer_id = ?", [
				customer.customer_id,
			]),
		).toEqual([]);
	});

	it("returns the persisted rows even when 100+ higher-scored matches exist elsewhere", () => {
		// Regression: the return read used the board-paginated query (LIMIT 100,
		// score DESC, no customer filter), so once the table held 100 stronger
		// rows a fresh lower-scored screening returned [] despite a good write.
		const crowd = createCustomer(db, {
			customer_reference: "R-CROWD",
			name: "Crowd",
		});
		recheck(
			crowd.customer_id,
			Array.from({ length: 101 }, (_, i) =>
				makeTiered({ ofac_entity_id: `e-high-${i}`, score: 0.99 }),
			),
		);

		const late = createCustomer(db, {
			customer_reference: "R-LATE",
			name: "Late Low",
		});
		const rows = recheck(late.customer_id, [
			makeTiered({ ofac_entity_id: "e-low", score: 0.1, tier: "WEAK" }),
		]);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.ofac_entity_id).toBe("e-low");
	});
});

describe("listReviewMatches", () => {
	it("lists every match of every customer, the strongest first", () => {
		// It used to stop at 100: whoever came after that was shown to nobody.
		const perCustomer = Array.from({ length: 50 }, (_, index) =>
			makeTiered({ ofac_entity_id: `e-${index}`, score: index / 50 }),
		);
		for (const reference of ["R-1", "R-2", "R-3"]) {
			const { customer_id } = createCustomer(db, {
				customer_reference: reference,
				name: "Ann",
			});
			recheck(customer_id, perCustomer);
		}

		const scores = listReviewMatches(db).map((row) => row.match_score);

		expect(scores).toHaveLength(150);
		expect(scores).toEqual([...scores].sort((a, b) => b - a));
	});

	it("says for each match whether it changed since somebody decided", () => {
		const { customer_id } = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [first] = recheck(customer_id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp1" }),
		]);
		if (first === undefined) throw new Error("row missing");
		resolveMatch(db, first.match_id, "FALSE_POSITIVE", "alice");
		recheck(customer_id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp2" }),
			makeTiered({ ofac_entity_id: "e-b", material_fingerprint: "fp3" }),
		]);

		const states = listReviewMatches(db).map((row) => [
			row.ofac_entity_id,
			row.review_state,
		]);

		expect(new Map(states as [string, string][])).toEqual(
			new Map([
				["e-a", "CHANGED"],
				["e-b", "CURRENT"],
			]),
		);
	});

	it("puts a listed name with every typed word first, whatever it scores", () => {
		const { customer_id } = createCustomer(db, {
			customer_reference: "R",
			name: "Nicolas Maduro",
		});
		const stored = recheck(customer_id, [
			makeTiered({ ofac_entity_id: "e-stranger", score: 0.66 }),
			makeTiered({
				ofac_entity_id: "e-maduro",
				score: 0.54,
				named_as: "MADURO MOROS, Nicolas",
			}),
		]);
		const order = ["e-maduro", "e-stranger"];
		expect(stored.map((r) => r.ofac_entity_id)).toEqual(order);
		expect(listReviewMatches(db).map((r) => r.ofac_entity_id)).toEqual(order);
		expect(stored.map((r) => r.named_as)).toEqual([
			"MADURO MOROS, Nicolas",
			null,
		]);
	});

	it("gives one customer's matches when asked for one customer", () => {
		const [one, two] = ["R1", "R2"].map((customer_reference) =>
			createCustomer(db, { customer_reference, name: "Ann" }),
		);
		if (one === undefined || two === undefined) throw new Error("row missing");
		recheck(one.customer_id, [makeTiered({ ofac_entity_id: "e-1" })]);
		recheck(two.customer_id, [makeTiered({ ofac_entity_id: "e-2" })]);

		const rows = listReviewMatches(db, two.customer_id);
		expect(rows.map((r) => r.ofac_entity_id)).toEqual(["e-2"]);
	});
});

describe("resolveMatch", () => {
	it("applies resolution + reviewer + notes and stamps resolved_at", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [row] = recheck(customer.customer_id, [makeTiered()]);
		if (row === undefined) throw new Error("row missing");
		const resolved = resolveMatch(
			db,
			row.match_id,
			"FALSE_POSITIVE",
			"alice",
			"noise",
		);
		expect(resolved.resolution_status).toBe("FALSE_POSITIVE");
		expect(resolved.reviewer_id).toBe("alice");
		expect(resolved.review_notes).toBe("noise");
	});

	it("records a new decision as it was made, and puts nobody else's name or note on it", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [row] = recheck(customer.customer_id, [makeTiered()]);
		if (row === undefined) throw new Error("row missing");
		resolveMatch(db, row.match_id, "FALSE_POSITIVE", "alice", "noise");

		const flipped = resolveMatch(db, row.match_id, "TRUE_POSITIVE");

		expect(flipped).toMatchObject({
			resolution_status: "TRUE_POSITIVE",
			reviewer_id: null,
			review_notes: null,
		});
		// What alice decided, and why, stays in the history.
		expect(getMatchEvents(db, row.match_id)).toContainEqual(
			expect.objectContaining({
				to_status: "FALSE_POSITIVE",
				reviewer_id: "alice",
				notes: "noise",
			}),
		);
	});

	it("keeps a decision and its entry in the history together, or neither", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [match] = recheck(customer.customer_id, [makeTiered()]);
		if (match === undefined) throw new Error("row missing");
		db.exec(`CREATE TRIGGER full_disk BEFORE INSERT ON match_events
			BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);

		expect(() => resolveMatch(db, match.match_id, "TRUE_POSITIVE")).toThrow(
			/the disk is full/,
		);

		expect(listReviewMatches(db)).toEqual([match]);
	});

	it("rejects values outside the API regex (review.py:148)", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [row] = recheck(customer.customer_id, [makeTiered()]);
		if (row === undefined) throw new Error("row missing");
		expect(() => resolveMatch(db, row.match_id, "PENDING")).toThrow(
			InvalidResolutionError,
		);
		expect(() => resolveMatch(db, row.match_id, "nonsense")).toThrow(
			InvalidResolutionError,
		);
	});

	it("throws NotFoundError for an unknown match id", () => {
		expect(() => resolveMatch(db, "nope", "RESOLVED")).toThrow(NotFoundError);
	});
});

describe("settings", () => {
	it("returns null when unset, then round-trips and overwrites", () => {
		expect(getSetting(db, "analyst_name")).toBeNull();
		setSetting(db, "analyst_name", "Avery Analyst");
		expect(getSetting(db, "analyst_name")).toBe("Avery Analyst");
		setSetting(db, "analyst_name", "Blake");
		expect(getSetting(db, "analyst_name")).toBe("Blake");
	});
});

describe("storeCheck, later checks", () => {
	it("inserts a fresh match set as PENDING for a customer with no prior matches", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const rows = recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-a", score: 0.9, tier: "STRONG" }),
			makeTiered({ ofac_entity_id: "e-b", score: 0.7, tier: "POSSIBLE" }),
		]);
		expect(rows.map((r) => r.ofac_entity_id)).toEqual(["e-a", "e-b"]);
		expect(rows.every((r) => r.resolution_status === "PENDING")).toBe(true);
	});

	it("PRESERVES a prior resolution (status + resolved_at + reviewer + notes) for a still-matching entity", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [first] = recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-keep" }),
		]);
		if (first === undefined) throw new Error("row missing");
		resolveMatch(db, first.match_id, "FALSE_POSITIVE", "alice", "noise");
		const resolvedAtBefore = db.selectObjects(
			"SELECT resolved_at FROM kyc_matches WHERE customer_id = ?",
			[customer.customer_id],
		)[0]?.resolved_at;
		expect(typeof resolvedAtBefore).toBe("string");

		const [again] = recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-keep", score: 0.7, tier: "POSSIBLE" }),
		]);
		if (again === undefined) throw new Error("row missing");
		expect(again.resolution_status).toBe("FALSE_POSITIVE");
		expect(again.reviewer_id).toBe("alice");
		expect(again.review_notes).toBe("noise");
		// The refreshed score/tier carry through alongside the preserved disposition.
		expect(again.match_score).toBe(0.7);
		expect(again.tier).toBe("POSSIBLE");
		// resolved_at preserved (not nulled, not re-stamped to detection time).
		const resolvedAtAfter = db.selectObjects(
			"SELECT resolved_at FROM kyc_matches WHERE customer_id = ?",
			[customer.customer_id],
		)[0]?.resolved_at;
		expect(resolvedAtAfter).toBe(resolvedAtBefore);
	});

	it("DROPS a stale hit whose entity is absent from the new set, preserving the survivor", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const rows = recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-a" }),
			makeTiered({ ofac_entity_id: "e-b" }),
		]);
		const a = rows.find((r) => r.ofac_entity_id === "e-a");
		if (a === undefined) throw new Error("row missing");
		resolveMatch(db, a.match_id, "FALSE_POSITIVE", "alice");

		const after = recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-a" }),
		]);
		expect(after.map((r) => r.ofac_entity_id)).toEqual(["e-a"]);
		expect(after[0]?.resolution_status).toBe("FALSE_POSITIVE");
		// e-b is gone entirely.
		expect(listReviewMatches(db).map((r) => r.ofac_entity_id)).toEqual(["e-a"]);
	});

	it("with an empty array clears ALL of a customer's matches", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-a" }),
			makeTiered({ ofac_entity_id: "e-b" }),
		]);
		const after = recheck(customer.customer_id, []);
		expect(after).toHaveLength(0);
		expect(listReviewMatches(db)).toHaveLength(0);
	});

	it("only affects the target customer — a second customer's matches are untouched", () => {
		const one = createCustomer(db, { customer_reference: "R1", name: "A" });
		const two = createCustomer(db, { customer_reference: "R2", name: "B" });
		recheck(one.customer_id, [makeTiered({ ofac_entity_id: "e-1" })]);
		recheck(two.customer_id, [makeTiered({ ofac_entity_id: "e-2" })]);

		recheck(one.customer_id, []);

		const twoRows = listReviewMatches(db).filter(
			(r) => r.customer_id === two.customer_id,
		);
		expect(twoRows.map((r) => r.ofac_entity_id)).toEqual(["e-2"]);
	});

	it("a failure half-way leaves the matches and the proof as they were", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-existing" }),
		]);
		const before = getCustomer(db, customer.customer_id);
		const broken = makeTiered({
			ofac_entity_id: "e-broken",
			sanctioned_name: null as unknown as string,
		});
		const check = checkOf(customer.customer_id, {
			matches: [makeTiered(), broken],
			listVersion: "DEMO_SDN@v2",
		});
		expect(() => storeCheck(db, check)).toThrow();
		expect(listReviewMatches(db).map((r) => r.ofac_entity_id)).toEqual([
			"e-existing",
		]);
		expect(getCustomer(db, customer.customer_id)).toEqual(before);
	});
});

describe("storeCheck speaks only for the lists that were searched", () => {
	const US = "OFAC_SDN";
	const EU = "EU_CONSOLIDATED";

	/** A customer with one match on the US list and one on the EU list. */
	function customerOnTwoLists(): string {
		const { customer_id } = createCustomer(db, {
			customer_reference: "R",
			name: "Boris Vymyshlyenny",
		});
		recheck(
			customer_id,
			[
				makeTiered({ ofac_entity_id: "us-1", source_list: US }),
				makeTiered({ ofac_entity_id: "eu-1", source_list: EU }),
			],
			[US, EU],
		);
		return customer_id;
	}

	function suppressedEntities(): ReadonlyArray<unknown> {
		return db
			.selectObjects(
				"SELECT ofac_entity_id FROM match_events WHERE event_type = 'SUPPRESSED'",
			)
			.map((row) => row.ofac_entity_id);
	}

	it("keeps an EU match, untouched, when a later check searches the US list only", () => {
		const id = customerOnTwoLists();
		const before = listReviewMatches(db).find((row) => row.source_list === EU);

		const after = recheck(id, [], [US]);

		expect(after).toEqual([before]);
		// Not a word in the history either: nobody looked at that list.
		expect(suppressedEntities()).toEqual(["us-1"]);
	});

	it("still drops an EU match once the EU list is searched and no longer has it", () => {
		const id = customerOnTwoLists();

		expect(recheck(id, [], [US, EU])).toEqual([]);
		expect([...suppressedEntities()].sort()).toEqual(["eu-1", "us-1"]);
	});

	it("clears nothing when no list was searched at all", () => {
		const id = customerOnTwoLists();

		expect(recheck(id, [], [])).toHaveLength(2);
		expect(suppressedEntities()).toEqual([]);
	});
});

describe("a decision somebody made is never lost", () => {
	/** A customer whose one match was confirmed, with a reviewer and a note. */
	function confirmedMatch() {
		const { customer_id: customerId } = createCustomer(db, {
			customer_reference: "R",
			name: "Boris Vymyshlyenny",
		});
		const [found] = recheck(customerId, [makeTiered()]);
		if (found === undefined) throw new Error("row missing");
		const decided = resolveMatch(
			db,
			found.match_id,
			"TRUE_POSITIVE",
			"Avery Analyst",
			"Passport checked, same person",
		);
		return { customerId, decided };
	}

	const history = (matchId: string) =>
		getMatchEvents(db, matchId).map((event) => event.event_type);

	it("stays when the check no longer finds the match, and says so", () => {
		// A stricter setting, a name taken off the list, a corrected customer name.
		const { customerId, decided } = confirmedMatch();

		expect(recheck(customerId, [])).toEqual([
			{ ...decided, review_state: "NOT_FOUND" },
		]);
	});

	it("says it once in the history, however often the customer is checked again", () => {
		const { customerId, decided } = confirmedMatch();
		recheck(customerId, []);
		recheck(customerId, []);

		expect(history(decided.match_id)).toEqual([
			"DETECTED",
			"DISPOSITIONED",
			"SUPPRESSED",
		]);
		expect(getMatchEvents(db, decided.match_id).at(-1)).toMatchObject({
			from_status: "TRUE_POSITIVE",
			to_status: "TRUE_POSITIVE",
		});
	});

	it("still stands when the same match is found again", () => {
		const { customerId, decided } = confirmedMatch();
		recheck(customerId, []);

		expect(recheck(customerId, [makeTiered()])).toEqual([decided]);
		expect(history(decided.match_id).at(-1)).toBe("DETECTED");
	});

	it("asks for a new look when the match comes back with other details", () => {
		const { customerId } = confirmedMatch();
		recheck(customerId, []);

		const [back] = recheck(customerId, [
			makeTiered({ material_fingerprint: "fp-other" }),
		]);

		expect(back).toMatchObject({
			resolution_status: "TRUE_POSITIVE",
			review_state: "CHANGED",
		});
	});

	it("does not forget that changed details were never looked at", () => {
		const { customerId } = confirmedMatch();
		const changed = makeTiered({ material_fingerprint: "fp-other" });
		recheck(customerId, [changed]);
		recheck(customerId, []);

		const [back] = recheck(customerId, [changed]);

		expect(back?.review_state).toBe("CHANGED");
	});

	it("can be changed while the match is gone, and the match still counts as gone", () => {
		const { customerId, decided } = confirmedMatch();
		recheck(customerId, []);

		expect(
			resolveMatch(db, decided.match_id, "FALSE_POSITIVE", "Blake"),
		).toMatchObject({
			resolution_status: "FALSE_POSITIVE",
			review_state: "NOT_FOUND",
		});
	});

	describe("also when an earlier version of the app dropped it", () => {
		/** Earlier versions deleted a decided match that one check did not find. Only
		 * the history kept the decision. */
		const deletedIt = () => db.exec("DELETE FROM kyc_matches");

		/** When the next check found the match again, they listed it as a new one. */
		const listedItAsNew = () =>
			db.exec(`UPDATE kyc_matches SET resolution_status = 'PENDING',
			   resolved_at = NULL, reviewer_id = NULL, review_notes = NULL`);

		const DECISION = {
			resolution_status: "TRUE_POSITIVE",
			resolved_at: "2026-12-01T09:00:00.000Z",
			reviewer_id: "Avery Analyst",
			review_notes: "Passport checked, same person",
		};
		const storedDecisions = () =>
			db.selectObjects(
				`SELECT resolution_status, resolved_at, reviewer_id, review_notes
				 FROM kyc_matches`,
			);

		beforeEach(() => {
			vi.useFakeTimers({ now: new Date(DECISION.resolved_at) });
		});
		const aMonthLater = () =>
			vi.setSystemTime(new Date("2027-01-01T09:00:00Z"));

		it.each([
			["deleted the match", deletedIt],
			["had listed it as a new one", listedItAsNew],
		])(
			"comes back with the match and asks for a new look: it %s",
			(_, drop) => {
				const { customerId } = confirmedMatch();
				drop();
				aMonthLater();

				const [back] = recheck(customerId, [makeTiered()]);

				expect(storedDecisions()).toEqual([DECISION]);
				// What the match looked like back then is gone, so it may have changed.
				expect(back?.review_state).toBe("CHANGED");
				expect(getMatchEvents(db, back?.match_id ?? "").at(-1)).toMatchObject({
					event_type: "DETECTED",
					from_status: "TRUE_POSITIVE",
					to_status: "TRUE_POSITIVE",
				});
			},
		);

		it("comes back even if the match is not found any more", () => {
			const { customerId } = confirmedMatch();
			listedItAsNew();
			aMonthLater();

			const [gone] = recheck(customerId, []);

			expect(storedDecisions()).toEqual([DECISION]);
			expect(gone?.review_state).toBe("NOT_FOUND");
		});

		it("is the last decision, with its own name and note", () => {
			const { customerId, decided } = confirmedMatch();
			resolveMatch(db, decided.match_id, "FALSE_POSITIVE", "Blake");
			deletedIt();

			recheck(customerId, [makeTiered()]);

			expect(storedDecisions()).toEqual([
				{
					...DECISION,
					resolution_status: "FALSE_POSITIVE",
					reviewer_id: "Blake",
					review_notes: null,
				},
			]);
		});

		it("does not count as a new match, and is settled once somebody has looked", () => {
			const { customerId } = confirmedMatch();
			deletedIt();

			const outcome = storeCheck(
				db,
				checkOf(customerId, { matches: [makeTiered()] }),
			);
			const [back] = outcome?.matches ?? [];
			if (back === undefined) throw new Error("row missing");
			const settled = resolveMatch(db, back.match_id, "TRUE_POSITIVE", "Blake");

			expect(outcome?.newHits).toBe(0);
			expect(settled.review_state).toBe("CURRENT");
			expect(recheck(customerId, [makeTiered()])).toEqual([settled]);
		});
	});

	it("can be made while the customer is being checked again", () => {
		const { customer_id: customerId } = createCustomer(db, {
			customer_reference: "R",
			name: "Boris Vymyshlyenny",
		});
		const [onScreen] = recheck(customerId, [makeTiered()]);
		if (onScreen === undefined) throw new Error("row missing");
		recheck(customerId, [makeTiered({ score: 0.7, tier: "POSSIBLE" })]);

		// The person decides about the row they were reading all along.
		expect(resolveMatch(db, onScreen.match_id, "TRUE_POSITIVE")).toMatchObject({
			resolution_status: "TRUE_POSITIVE",
			match_score: 0.7,
		});
	});
});

describe("match_events audit trail", () => {
	it("records a DETECTED event per new match", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [row] = recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-a" }),
		]);
		if (row === undefined) throw new Error("row missing");
		const events = getMatchEvents(db, row.match_id);
		expect(events.map((e) => e.event_type)).toEqual(["DETECTED"]);
		expect(events[0]?.to_status).toBe("PENDING");
		expect(events[0]?.match_id).toBe(row.match_id);
	});

	it("records DISPOSITIONED with from/to status on resolveMatch", () => {
		const customer = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [row] = recheck(customer.customer_id, [
			makeTiered({ ofac_entity_id: "e-a" }),
		]);
		if (row === undefined) throw new Error("row missing");
		resolveMatch(db, row.match_id, "FALSE_POSITIVE", "alice", "noise");
		const events = getMatchEvents(db, row.match_id);
		expect(events.map((e) => e.event_type)).toEqual([
			"DETECTED",
			"DISPOSITIONED",
		]);
		const dispo = events[1];
		expect(dispo?.from_status).toBe("PENDING");
		expect(dispo?.to_status).toBe("FALSE_POSITIVE");
		expect(dispo?.reviewer_id).toBe("alice");
		expect(dispo?.notes).toBe("noise");
	});

	it("a match keeps its id and the day it was first found, so its history stays in one piece", () => {
		vi.useFakeTimers({ now: new Date("2026-12-01T09:00:00Z") });
		const { customer_id: customerId } = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [first] = recheck(customerId, [makeTiered()]);
		if (first === undefined) throw new Error("row missing");
		resolveMatch(db, first.match_id, "FALSE_POSITIVE", "alice");
		vi.setSystemTime(new Date("2027-01-01T09:00:00Z"));

		const [second] = recheck(customerId, [
			makeTiered({ score: 0.7, material_fingerprint: "fp-other" }),
		]);

		expect(second).toMatchObject({
			match_id: first.match_id,
			detected_at: "2026-12-01T09:00:00.000Z",
			match_score: 0.7,
		});
		expect(
			getMatchEvents(db, first.match_id).map((event) => event.event_type),
		).toEqual(["DETECTED", "DISPOSITIONED", "CHANGED"]);
	});

	it("finds the history an earlier version wrote under a match's old id", () => {
		// Until this version a match got a new id at every check. Events cannot be
		// rewritten, so those databases still hold the old ids.
		const { customer_id: customerId } = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		const [match] = recheck(customerId, [makeTiered()]);
		if (match === undefined) throw new Error("row missing");
		db.exec("UPDATE kyc_matches SET match_id = 'a-newer-id'");

		expect(
			getMatchEvents(db, "a-newer-id").map((event) => event.match_id),
		).toEqual([match.match_id]);
	});
});

describe("storeCheck re-review (material fingerprint)", () => {
	function seed(reference: string): string {
		const customer = createCustomer(db, {
			customer_reference: reference,
			name: "Ann",
		});
		return customer.customer_id;
	}

	it("NO prior -> PENDING/CURRENT, stores the fingerprint, emits DETECTED", () => {
		const id = seed("R");
		const [row] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp1" }),
		]);
		if (row === undefined) throw new Error("row missing");
		expect(row.resolution_status).toBe("PENDING");
		expect(row.review_state).toBe("CURRENT");
		expect(getMatchEvents(db, row.match_id).map((e) => e.event_type)).toEqual([
			"DETECTED",
		]);
	});

	it("UNCHANGED fingerprint -> carry disposition + state, suppress (no event)", () => {
		const id = seed("R");
		const [first] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp1" }),
		]);
		if (first === undefined) throw new Error("row missing");
		resolveMatch(db, first.match_id, "FALSE_POSITIVE", "alice");
		const eventsBefore = getMatchEvents(db, first.match_id).length;
		const [again] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp1" }),
		]);
		if (again === undefined) throw new Error("row missing");
		expect(again.resolution_status).toBe("FALSE_POSITIVE");
		expect(again.review_state).toBe("CURRENT");
		// No new event was appended for the unchanged, suppressed hit.
		expect(getMatchEvents(db, again.match_id).length).toBe(eventsBefore);
	});

	it("CHANGED fingerprint -> carry disposition, set CHANGED, emit CHANGED", () => {
		const id = seed("R");
		const [first] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp1" }),
		]);
		if (first === undefined) throw new Error("row missing");
		resolveMatch(db, first.match_id, "FALSE_POSITIVE", "alice", "noise");
		const [again] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp2" }),
		]);
		if (again === undefined) throw new Error("row missing");
		// Disposition NEVER cleared; review_state flips to CHANGED.
		expect(again.resolution_status).toBe("FALSE_POSITIVE");
		expect(again.reviewer_id).toBe("alice");
		expect(again.review_notes).toBe("noise");
		expect(again.review_state).toBe("CHANGED");
		expect(getMatchEvents(db, again.match_id).at(-1)?.event_type).toBe(
			"CHANGED",
		);
	});

	it("NULL prior fingerprint (migrated row) -> adopt silently, NO CHANGED event", () => {
		const id = seed("R");
		// Simulate a migrated row: insert with a NULL material_fingerprint directly.
		const matchId = crypto.randomUUID();
		db.exec(
			`INSERT INTO kyc_matches (match_id, customer_id, ofac_entity_id, match_score,
			   match_tier, sanctioned_name, source_list, reasons, explanation, detected_at,
			   resolution_status, review_state)
			 VALUES (?, ?, 'e-a', 0.9, 'STRONG', 'X', 'DEMO_SDN', '[]', 'x', 't', 'PENDING', 'CURRENT')`,
			[matchId, id],
		);
		const [again] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp-new" }),
		]);
		if (again === undefined) throw new Error("row missing");
		expect(again.review_state).toBe("CURRENT");
		const stored = db.selectObjects(
			"SELECT material_fingerprint FROM kyc_matches WHERE customer_id = ?",
			[id],
		)[0]?.material_fingerprint;
		expect(stored).toBe("fp-new");
		// No CHANGED event: the backfill is silent.
		expect(
			getMatchEvents(db, again.match_id).map((e) => e.event_type),
		).not.toContain("CHANGED");
	});

	it("entity absent from the new set -> SUPPRESSED event (match_id null)", () => {
		const id = seed("R");
		recheck(id, [
			makeTiered({ ofac_entity_id: "e-gone", material_fingerprint: "fp1" }),
			makeTiered({ ofac_entity_id: "e-stay", material_fingerprint: "fp2" }),
		]);
		recheck(id, [
			makeTiered({ ofac_entity_id: "e-stay", material_fingerprint: "fp2" }),
		]);
		// History for the suppressed entity survives (queried by entity pair).
		const suppressed = db
			.selectObjects(
				"SELECT event_type, match_id FROM match_events WHERE ofac_entity_id = 'e-gone' ORDER BY at",
			)
			.map((r) => r.event_type);
		expect(suppressed).toContain("SUPPRESSED");
	});

	it("re-dispositioning a CHANGED match resets review_state to CURRENT", () => {
		const id = seed("R");
		const [first] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp1" }),
		]);
		if (first === undefined) throw new Error("row missing");
		resolveMatch(db, first.match_id, "FALSE_POSITIVE", "alice");
		const [changed] = recheck(id, [
			makeTiered({ ofac_entity_id: "e-a", material_fingerprint: "fp2" }),
		]);
		if (changed === undefined) throw new Error("row missing");
		expect(changed.review_state).toBe("CHANGED");
		const after = resolveMatch(db, changed.match_id, "TRUE_POSITIVE", "bob");
		expect(after.review_state).toBe("CURRENT");
	});
});

describe("createCustomer check-then-insert race", () => {
	it("maps a db-level UNIQUE reference violation to DuplicateReferenceError", () => {
		createCustomer(db, { customer_reference: "REF-RACE", name: "A" });
		// Simulate the race: the SELECT guard sees no row, yet the INSERT still
		// collides on the UNIQUE constraint (customers/service.py _persist_customer).
		const racy: SqlDatabase = {
			...db,
			selectObjects: (sql, bind) =>
				sql.includes("customer_reference = ?")
					? []
					: db.selectObjects(sql, bind),
		};
		expect(() =>
			createCustomer(racy, { customer_reference: "REF-RACE", name: "B" }),
		).toThrow(DuplicateReferenceError);
	});
});

describe("screening proof", () => {
	/** The proof a check left behind, or what became of it. */
	const proofOf = (customerId: string) => {
		const row = getCustomer(db, customerId);
		return [row?.screened_at, row?.screened_list_version];
	};

	const leftOut = (customerId: string) =>
		getCustomer(db, customerId)?.matches_left_out;

	function customer(): string {
		return createCustomer(db, {
			customer_reference: "REF-P",
			name: "Ann Example",
			country: "GB",
		}).customer_id;
	}

	it("a new customer carries no proof of screening", () => {
		expect(proofOf(customer())).toEqual([null, null]);
	});

	it("records when and against which lists the customer was checked", () => {
		vi.useFakeTimers({ now: new Date("2027-01-01T09:00:00Z") });
		const id = customer();

		storeCheck(db, checkOf(id, { listVersion: "OFAC_SDN@v1|UN@v2" }));

		expect(proofOf(id)).toEqual([
			"2027-01-01T09:00:00.000Z",
			"OFAC_SDN@v1|UN@v2",
		]);
	});

	it("with no list searched, says so on a first check and never replaces an earlier one", () => {
		const nothing = { searchedLists: [], listVersion: "" };
		const id = customer();
		storeCheck(db, checkOf(id, nothing));
		expect(proofOf(id)[1]).toBe("");

		recheck(id, []);
		storeCheck(db, checkOf(id, nothing));
		expect(proofOf(id)[1]).toBe("DEMO_SDN@v1");
	});

	it("records how many more matches the check found than it could show", () => {
		const id = customer();
		expect(leftOut(id)).toBe(0);
		storeCheck(db, checkOf(id, { leftOut: 25 }));
		expect(leftOut(id)).toBe(25);
		recheck(id, []);
		expect(leftOut(id)).toBe(0);
	});

	it("does not count a check that an older version of the app made", () => {
		// Somebody steps back to an older version and adds a customer there. That
		// version compares names by an older rule and writes down the lists only.
		const id = customer();
		recheck(id, []);
		db.exec("UPDATE customers SET screened_list_version = 'DEMO_SDN@v1'");

		expect(proofOf(id)[1]).toBeNull();
	});

	it.each([
		["another name", () => ({ name: "Ann Renamed" })],
		["another country", () => ({ country: "FR" })],
	])(
		"%s voids the last check: nobody has looked for this person yet",
		(_what, change) => {
			const id = customer();
			storeCheck(db, checkOf(id, { leftOut: 25 }));

			updateCustomer(db, id, change());

			expect(proofOf(id)).toEqual([null, null]);
			expect(leftOut(id)).toBe(0);
		},
	);

	it("a status/risk change or an unchanged name keeps the proof", () => {
		const id = customer();
		recheck(id, []);
		updateCustomer(db, id, {
			onboarding_status: "ACTIVE",
			kyc_risk_rating: "LOW",
			name: "Ann Example",
			country: "GB",
		});
		expect(proofOf(id)[1]).toBe("DEMO_SDN@v1");
	});
});

describe("a check is stored only while it still holds", () => {
	const STRICTNESS = "screening_sensitivity";

	/** A customer nobody checked yet, so only what the test changes can differ. */
	function uncheckedCustomer(): string {
		return createCustomer(db, {
			customer_reference: "REF-1",
			name: "Anna Clean",
			country: "RU",
			dob: "1971-04-03",
		}).customer_id;
	}

	/** A check that read the customer and the strictness, and is still searching. */
	const runningCheck = (id: string) =>
		checkOf(id, {
			settings: { [STRICTNESS]: getSetting(db, STRICTNESS) },
			matches: [makeTiered()],
		});

	it.each([
		["name", "Ivan Fakovich"],
		["country", "BY"],
		["dob", "1971-03-04"],
	])(
		"another %s: nothing of it is kept, and the customer stays due",
		(field, value) => {
			const id = uncheckedCustomer();
			const check = runningCheck(id);
			db.exec(`UPDATE customers SET ${field} = ?`, [value]);
			const changed = getCustomer(db, id);

			expect(storeCheck(db, check)).toEqual({
				stored: false,
				customer: changed,
				matches: [],
				newHits: 0,
				clearedHits: 0,
			});
			expect(getCustomer(db, id)).toEqual(changed);
			expect(listReviewMatches(db)).toEqual([]);
		},
	);

	it("another strictness: nothing of it is kept", () => {
		const id = uncheckedCustomer();
		const check = runningCheck(id);
		setSetting(db, STRICTNESS, "strict");

		expect(storeCheck(db, check)).toMatchObject({ stored: false, matches: [] });
	});

	it("another check stored first: that one stays, and is what the caller gets back", () => {
		const id = uncheckedCustomer();
		const slow = runningCheck(id);
		const quick = [makeTiered({ ofac_entity_id: "DEMO_SDN:0002" })];
		const kept = storeCheck(
			db,
			checkOf(id, { matches: quick, listVersion: "DEMO_SDN@v2" }),
		);

		expect(storeCheck(db, slow)).toEqual({
			...kept,
			stored: false,
			newHits: 0,
		});
	});

	it("a deleted customer: nothing is stored about them", () => {
		const id = uncheckedCustomer();
		const check = runningCheck(id);
		deleteCustomer(db, id);

		expect(storeCheck(db, check)).toBeNull();
		expect(db.selectObjects("SELECT * FROM match_events")).toEqual([]);
	});

	it("an approval or a decision made meanwhile does not throw the result away", () => {
		const id = uncheckedCustomer();
		const [match] = recheck(id, [makeTiered()]);
		if (match === undefined) throw new Error("row missing");
		const check = runningCheck(id);
		updateCustomer(db, id, { onboarding_status: "ACTIVE" });
		resolveMatch(db, match.match_id, "TRUE_POSITIVE", "Avery Analyst");

		expect(storeCheck(db, check)).toMatchObject({
			stored: true,
			customer: { onboarding_status: "ACTIVE" },
			matches: [{ resolution_status: "TRUE_POSITIVE" }],
		});
	});
});

describe("storeCheck counts what it changed", () => {
	const match = (entity: string) => makeTiered({ ofac_entity_id: entity });

	/** A customer with one undecided match for each of these listed people. */
	function customerWith(...entities: ReadonlyArray<string>): string {
		const { customer_id: id } = createCustomer(db, {
			customer_reference: "R",
			name: "Ann",
		});
		recheck(id, entities.map(match));
		return id;
	}

	it("new matches, and undecided ones that no longer fit and went", () => {
		const id = customerWith("stays", "goes", "was decided, so it stays");
		const decided = listReviewMatches(db).find(
			(row) => row.ofac_entity_id === "was decided, so it stays",
		);
		if (decided === undefined) throw new Error("row missing");
		resolveMatch(db, decided.match_id, "TRUE_POSITIVE");
		const next = { matches: [match("stays"), match("new")] };

		expect(storeCheck(db, checkOf(id, next))).toMatchObject({
			newHits: 1,
			clearedHits: 1,
		});
		// Nothing changed since, so there is nothing to count.
		expect(storeCheck(db, checkOf(id, next))).toMatchObject({
			newHits: 0,
			clearedHits: 0,
		});
	});

	it("but not a match that only made room for a closer one: it still fits", () => {
		const id = customerWith("made room");

		const closer = checkOf(id, { matches: [match("closer")], leftOut: 1 });

		expect(storeCheck(db, closer)).toMatchObject({
			newHits: 1,
			clearedHits: 0,
		});
	});
});

describe("saveScreeningSettings", () => {
	function twoCheckedCustomers(): void {
		for (const reference of ["R1", "R2"]) {
			const { customer_id } = createCustomer(db, {
				customer_reference: reference,
				name: "Ann",
			});
			storeCheck(db, checkOf(customer_id, { leftOut: 25 }));
		}
	}
	const proofs = () =>
		listCustomers(db).map((row) => [
			row.screened_at,
			row.screened_list_version,
			row.matches_left_out,
		]);

	it("saves the strictness and makes every customer due", () => {
		twoCheckedCustomers();

		saveScreeningSettings(db, { a: "strict", b: "{}" });

		expect([getSetting(db, "a"), getSetting(db, "b")]).toEqual([
			"strict",
			"{}",
		]);
		expect(proofs()).toEqual([
			[null, null, 0],
			[null, null, 0],
		]);
	});

	it("does both or neither", () => {
		twoCheckedCustomers();
		const before = proofs();
		const broken = { a: "strict", b: null as unknown as string };

		expect(() => saveScreeningSettings(db, broken)).toThrow();

		expect(getSetting(db, "a")).toBeNull();
		expect(proofs()).toEqual(before);
	});
});

describe("deleteUntouched", () => {
	/** Three customers of one import, each with a match and its history. */
	function importThree(): string[] {
		const ids = createCustomers(db, [
			{ customer_reference: "C-1", name: "Ann" },
			{ customer_reference: "C-2", name: "Ben" },
			{ customer_reference: "C-3", name: "Cleo" },
		]).map((row) => row.customer_id);
		for (const id of ids) recheck(id, [makeTiered()]);
		return ids;
	}

	function decideAbout(customerId: string): void {
		const [match] = listReviewMatches(db, customerId);
		if (match === undefined) throw new Error("match missing");
		resolveMatch(db, match.match_id, "FALSE_POSITIVE", "Avery Analyst");
	}

	const references = () =>
		listCustomers(db)
			.map((row) => row.customer_reference)
			.sort();

	beforeEach(() => {
		vi.useFakeTimers({ now: new Date("2027-01-02T10:00:00Z") });
	});

	it("takes out the customers it is given, with their matches and their history, and nobody else", () => {
		const before = createCustomer(db, {
			customer_reference: "OLD",
			name: "Di",
		});
		recheck(before.customer_id, [makeTiered()]);

		expect(deleteUntouched(db, importThree())).toBe(3);

		expect(references()).toEqual(["OLD"]);
		expect(listReviewMatches(db)).toHaveLength(1);
		expect(
			db.selectObjects("SELECT DISTINCT customer_id FROM match_events"),
		).toEqual([{ customer_id: before.customer_id }]);
	});

	it("keeps whoever somebody decided about, with the decision", () => {
		const ids = importThree();
		decideAbout(ids[1] as string);

		expect(deleteUntouched(db, ids)).toBe(2);

		expect(references()).toEqual(["C-2"]);
		expect(listReviewMatches(db)).toMatchObject([
			{ resolution_status: "FALSE_POSITIVE", reviewer_id: "Avery Analyst" },
		]);
	});

	it("keeps whoever somebody decided about, also when a later check found the match again", () => {
		const ids = importThree();
		decideAbout(ids[1] as string);
		recheck(ids[1] as string, [makeTiered({ score: 0.95 })]);

		expect(deleteUntouched(db, ids)).toBe(2);

		expect(references()).toEqual(["C-2"]);
	});

	it.each<[string, CustomerPatch]>([
		["a status", { onboarding_status: "ACTIVE" }],
		["a risk rating", { kyc_risk_rating: "HIGH" }],
		["another name", { name: "Benjamin" }],
	])("keeps whoever somebody gave %s", (_what, patch) => {
		const ids = importThree();
		vi.advanceTimersByTime(1000);
		updateCustomer(db, ids[1] as string, patch);

		expect(deleteUntouched(db, ids)).toBe(2);

		expect(references()).toEqual(["C-2"]);
	});

	it("does not take a check for the work of a person", () => {
		const ids = importThree();
		vi.advanceTimersByTime(1000);
		for (const id of ids) recheck(id, [makeTiered()]);

		expect(deleteUntouched(db, ids)).toBe(3);
	});

	it("counts only those it took out itself", () => {
		const ids = importThree();
		deleteCustomer(db, ids[0] as string);

		expect(deleteUntouched(db, ids)).toBe(2);
	});

	it("takes out nobody when one of them can't be deleted", () => {
		const ids = importThree();
		db.exec(`CREATE TRIGGER full_disk BEFORE DELETE ON customers
			WHEN OLD.customer_reference = 'C-2'
			BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);

		expect(() => deleteUntouched(db, ids)).toThrow(/the disk is full/);

		expect(references()).toEqual(["C-1", "C-2", "C-3"]);
		expect(listReviewMatches(db)).toHaveLength(3);
	});
});

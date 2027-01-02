// The KYC workstation domain contract. Field names mirror the verified backend
// rows (db/models.py Customer + WhitelistBlacklistMatch and api/v1/review.py's
// ReviewMatchRow) so the local tier and the server tier stay one product.

/**
 * Review tier for a match, ordered by descending strength (scoring/tiers.py:20).
 * Defined ONCE in @amlfilter/browser (its signed score receipt stamps a tier)
 * and re-exported here, so the two tiers cannot drift apart.
 */
import type { MatchTier } from "@amlfilter/browser";

export type { MatchTier };

/**
 * Whether a match still reflects the facts a reviewer last saw. CURRENT = the
 * disposition (if any) is still valid; CHANGED = the watchlist entity moved
 * materially since it was last dispositioned and needs a fresh look; NOT_FOUND =
 * somebody decided about it, and it was not in the results of the last check that
 * searched its list. Set by storeCheck; a new decision turns CHANGED into CURRENT.
 */
export type ReviewState = "CURRENT" | "CHANGED" | "NOT_FOUND";

/**
 * One append-only audit entry on a match's lifecycle. Lifecycle operations never
 * rewrite history, so a screened pair survives match-row rotation. Explicit
 * customer deletion erases the customer's events as the privacy boundary.
 */
export type MatchEventType =
	| "DETECTED"
	| "DISPOSITIONED"
	| "REOPENED"
	| "CHANGED"
	| "SUPPRESSED";

/** A single append-only match-lifecycle event (match_events row). */
export interface MatchEvent {
	readonly event_id: string;
	/** The match row this event was recorded against; null for SUPPRESSED. */
	readonly match_id: string | null;
	readonly customer_id: string;
	readonly ofac_entity_id: string;
	readonly event_type: MatchEventType;
	readonly from_status: string | null;
	readonly to_status: string | null;
	readonly reviewer_id: string | null;
	readonly notes: string | null;
	/** ISO-8601 timestamp. */
	readonly at: string;
}

/** Disposition lifecycle (db/models.py:336 column comment). */
export type ResolutionStatus =
	| "PENDING"
	| "FALSE_POSITIVE"
	| "TRUE_POSITIVE"
	| "RESOLVED";

/** One identity document supplied during onboarding (api/v1/customers.py). */
export interface IdDocument {
	readonly doc_type: string;
	readonly number: string;
	readonly issuing_country: string;
	readonly expiry?: string | null;
}

/** A persisted KYC customer (local mirror of backend `customers`). */
export interface CustomerRow {
	readonly customer_id: string;
	readonly customer_reference: string;
	readonly name: string;
	readonly country: string | null;
	/** ISO date string (YYYY-MM-DD), or null when not supplied. */
	readonly dob: string | null;
	readonly onboarding_status: string;
	readonly kyc_risk_rating: string | null;
	readonly id_documents: ReadonlyArray<IdDocument>;
	readonly onboarded_by: string;
	/** When the customer was last screened; null = never (or identity changed since). */
	readonly screened_at: string | null;
	/** Composite stamp of the lists that screen ran against; null = unproven, or
	 * proven by an older rule for names, which counts for nothing (proof.ts). */
	readonly screened_list_version: string | null;
	/** How many more matches that screen found than it could hand over. */
	readonly matches_left_out: number;
	readonly created_at: string;
	readonly updated_at: string;
}

/** Payload to insert a customer row (dup-rejection on customer_reference). */
export interface CreateCustomerPayload {
	readonly customer_reference: string;
	readonly name: string;
	readonly country?: string | null;
	/** ISO date string (YYYY-MM-DD), or null/absent when not supplied. */
	readonly dob?: string | null;
	readonly onboarded_by?: string;
	readonly id_documents?: ReadonlyArray<IdDocument>;
}

/** Partial customer update (mirrors CustomerUpdateRequest in app api.ts). */
export interface CustomerPatch {
	readonly onboarding_status?: string;
	readonly kyc_risk_rating?: string;
	readonly customer_reference?: string;
	/** Screened identity name. Empty string is treated as "no change". */
	readonly name?: string;
	/** ISO2 country. Empty string is treated as "no change". */
	readonly country?: string;
}

/** One explanation reason — same shape as @amlfilter/browser MatchReason. */
export interface MatchReasonJson {
	readonly signal: string;
	readonly value: number | string;
	readonly weight: number | null;
	readonly contribution: number | null;
	readonly description: string | null;
}

/** A screened + tiered match, ready to persist for the review board. */
export interface TieredMatch {
	readonly ofac_entity_id: string;
	readonly score: number;
	readonly tier: MatchTier;
	readonly sanctioned_name: string;
	readonly source_list: string;
	readonly list_version: string | null;
	readonly reasons: ReadonlyArray<MatchReasonJson>;
	readonly explanation: string;
	/**
	 * Stable hash of the screened identity pair (customer profile + entity
	 * identity-bearing fields). Lets a rescan tell "the same hit, re-seen" from
	 * "the hit materially changed" so a reviewer's disposition is only
	 * re-surfaced when the underlying facts actually moved. See fingerprint.ts.
	 */
	readonly material_fingerprint: string;
	/** The listed name that holds every typed word, or null when none does. */
	readonly named_as: string | null;
}

/** A review-board row: match + denormalized customer fields (review.py:31). */
export interface ReviewRow {
	readonly match_id: string;
	readonly ofac_entity_id: string;
	readonly tier: MatchTier;
	readonly match_score: number;
	readonly resolution_status: ResolutionStatus;
	readonly reviewer_id: string | null;
	readonly review_notes: string | null;
	readonly detected_at: string;
	readonly customer_id: string;
	readonly customer_reference: string;
	readonly customer_name: string;
	readonly sanctioned_name: string;
	readonly source_list: string;
	readonly list_version: string | null;
	readonly reasons: ReadonlyArray<MatchReasonJson>;
	readonly explanation: string;
	/** Whether this match changed materially since it was last dispositioned. */
	readonly review_state: ReviewState;
	/** The listed name that holds every word of the customer's, or null. */
	readonly named_as: string | null;
}

/** As a `limit`: every match there is. Reading them page by page while a check
 * is running can miss one that moves to an earlier page. */
export const NO_LIMIT = Number.MAX_SAFE_INTEGER;

/** A check of one customer that has ended, ready to be stored. */
export interface FinishedCheck {
	/** The customer as they were when the check began. */
	readonly customer: CustomerRow;
	/** The stored settings its strictness was read from. */
	readonly settings: Readonly<Record<string, string | null>>;
	readonly matches: ReadonlyArray<TieredMatch>;
	/** How many more matches it found than it could hand over. */
	readonly leftOut: number;
	/** The lists it went through; it says nothing about any other list. */
	readonly searchedLists: ReadonlyArray<string>;
	/** Those lists and their versions as one stamp; empty when there were none. */
	readonly listVersion: string;
}

/** What the store made of a finished check. */
export interface CheckOutcome {
	/** False when the check no longer held and nothing of it was kept: the customer
	 * or the strictness had changed, or another check was stored first. */
	readonly stored: boolean;
	/** The customer as now on record. */
	readonly customer: CustomerRow;
	/** Every match the customer now has. */
	readonly matches: ReadonlyArray<ReviewRow>;
	/** Matches this check added. */
	readonly newHits: number;
	/** Undecided matches that went, because they no longer fit. */
	readonly clearedHits: number;
}

/** Review-board filters (review.py:128–139 query params, camelCased). */
export interface ReviewFilters {
	readonly customerId?: string;
	readonly tier?: MatchTier;
	readonly resolutionStatus?: ResolutionStatus;
	/** Filter to matches in a given review state (CURRENT vs CHANGED). */
	readonly reviewState?: ReviewState;
	/**
	 * When true, return only matches that need attention: still PENDING OR
	 * materially CHANGED since their last disposition.
	 */
	readonly needsReview?: boolean;
	readonly limit?: number;
	readonly offset?: number;
}

/**
 * The persistence surface the main thread sees. `DbClient` implements it over
 * the DB worker; unit tests fake it in-memory.
 */
export interface WorkstationStore {
	open(): Promise<number>;
	createCustomer(payload: CreateCustomerPayload): Promise<CustomerRow>;
	/** Optional atomic bulk insert used by the customer spreadsheet importer. */
	createCustomers?(
		payloads: ReadonlyArray<CreateCustomerPayload>,
	): Promise<ReadonlyArray<CustomerRow>>;
	listCustomers(): Promise<ReadonlyArray<CustomerRow>>;
	getCustomer(customerId: string): Promise<CustomerRow | null>;
	updateCustomer(
		customerId: string,
		patch: CustomerPatch,
	): Promise<CustomerRow>;
	deleteCustomer(customerId: string): Promise<void>;
	/** Store a finished check if it still holds; null when the customer is gone. */
	storeCheck(check: FinishedCheck): Promise<CheckOutcome | null>;
	/** Save how strict a check is, and make every customer due in the same step. */
	saveScreeningSettings(
		settings: Readonly<Record<string, string>>,
	): Promise<void>;
	listReviewMatches(filters: ReviewFilters): Promise<ReadonlyArray<ReviewRow>>;
	/** How many matches fit the filters, whatever `limit` and `offset` say. */
	countReviewMatches(filters: ReviewFilters): Promise<number>;
	resolveMatch(
		matchId: string,
		resolution: string,
		reviewerId?: string,
		notes?: string,
	): Promise<ReviewRow>;
	/**
	 * The append-only-during-lifecycle audit trail for a match, ordered oldest-first.
	 * Events are found by the current match_id OR by
	 * the (customer_id, ofac_entity_id) pair, because earlier versions re-issued
	 * the row at every check.
	 */
	getMatchEvents(matchId: string): Promise<ReadonlyArray<MatchEvent>>;
	getSetting(key: string): Promise<string | null>;
	setSetting(key: string, value: string): Promise<void>;
}

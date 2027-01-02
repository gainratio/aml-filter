/**
 * What each customer row says about sanctions screening.
 *
 * The onboarding status (`PENDING_REVIEW`, `ACTIVE`, …) is a KYC approval step,
 * not a screening result: a customer with no matches is still awaiting approval.
 * Showing that status alone made a clean customer read as "pending review". This
 * module derives the screening result from the customer's review matches and from
 * the lists the last check went through, so the row can say "No matches" for a
 * clean customer and a count for one that still has matches to decide.
 */
import type { CatalogListInfo } from "@amlfilter/browser";
import type { ReviewMatch, ReviewMatchListParams } from "./api";
import { checkCoverage, type ListCoverage } from "./listCoverage";

/** Rows per review-match page; the store paginates (default 100). */
export const REVIEW_PAGE_SIZE = 500;

/** What the matches alone say about a customer. */
export type MatchState = "clear" | "toReview" | "confirmed" | "cleared";

/**
 * What the row may claim. "clear" and "cleared" need positive proof: the last
 * check went through the lists in use now, they are all the lists there are, and
 * none of them is out of date. Short of that the row says what is missing:
 *
 * - "partial" / "partialCleared": a list was left out, or is out of date;
 * - "checkAgain": other lists are in use now, or nobody recorded which were;
 * - "listsLoading": the lists are not known yet;
 * - "unknown": the matches could not be read.
 */
export type ScreeningState =
	| MatchState
	| "partial"
	| "partialCleared"
	| "checkAgain"
	| "listsLoading"
	| "unknown";

export interface ScreeningSummary {
	readonly state: MatchState;
	/** Matches still waiting for a decision (PENDING or materially CHANGED). */
	readonly open: number;
}

type ListPage = (
	params: Required<Pick<ReviewMatchListParams, "limit" | "offset">>,
) => Promise<ReviewMatch[]>;

const CLEAR: ScreeningSummary = { state: "clear", open: 0 };

/**
 * Read EVERY review match, page by page. One page would cap at the store's
 * limit, and a customer whose matches sat past it would wrongly read as clear.
 */
export async function listAllReviewMatches(
	listPage: ListPage,
): Promise<ReviewMatch[]> {
	const all: ReviewMatch[] = [];
	for (let offset = 0; ; offset += REVIEW_PAGE_SIZE) {
		const page = await listPage({ limit: REVIEW_PAGE_SIZE, offset });
		all.push(...page);
		if (page.length < REVIEW_PAGE_SIZE) return all;
	}
}

function isOpen(match: ReviewMatch): boolean {
	return (
		match.resolution_status === "PENDING" || match.review_state === "CHANGED"
	);
}

function summarize(matches: ReadonlyArray<ReviewMatch>): ScreeningSummary {
	const open = matches.filter(isOpen).length;
	if (open > 0) return { state: "toReview", open };
	const confirmed = matches.some(
		(match) => match.resolution_status === "TRUE_POSITIVE",
	);
	return { state: confirmed ? "confirmed" : "cleared", open: 0 };
}

/** Group matches by customer and summarize each customer's screening result. */
export function screeningSummaries(
	matches: ReadonlyArray<ReviewMatch>,
): ReadonlyMap<string, ScreeningSummary> {
	const byCustomer = new Map<string, ReviewMatch[]>();
	for (const match of matches) {
		if (match.customer_id === null) continue;
		const group = byCustomer.get(match.customer_id) ?? [];
		group.push(match);
		byCustomer.set(match.customer_id, group);
	}
	return new Map(
		[...byCustomer].map(([customerId, group]) => [
			customerId,
			summarize(group),
		]),
	);
}

export interface ScreeningView {
	readonly state: ScreeningState;
	readonly open: number;
	/** What the last check went through; null while that cannot be said. */
	readonly coverage: ListCoverage | null;
}

/** The screening proof fields a customer row carries. */
export interface ScreeningProof {
	readonly customer_id: string;
	readonly screened_list_version: string | null;
}

/** The lists this device checks against, and every list the website offers. */
export interface ListsInUse {
	/** Stamp of the loaded lists; null while there are none. */
	readonly version: string | null;
	/** Null when the website's list of lists could not be read. */
	readonly catalog: ReadonlyArray<CatalogListInfo> | null;
	/** The engine could not start, so no check can be vouched for. */
	readonly failed: boolean;
}

/** What a clean result is worth when the check left something out. */
const SHORT_OF_CLEAR = {
	clear: "partial",
	cleared: "partialCleared",
} as const satisfies Partial<Record<MatchState, ScreeningState>>;

/**
 * The row's screening state. Open or confirmed matches are real whatever the
 * proof says, so they always show. A clean or all-dismissed result is only
 * claimed when the check covered every list, with no list out of date.
 */
export function screeningStateFor(
	summaries: ReadonlyMap<string, ScreeningSummary> | null,
	customer: ScreeningProof,
	{ version, catalog, failed }: ListsInUse,
	now?: Date,
): ScreeningView {
	if (summaries === null) return { state: "unknown", open: 0, coverage: null };
	const { state, open } = screeningSummaryFor(summaries, customer.customer_id);
	const stamp = customer.screened_list_version;
	const coverage = version === null ? null : checkCoverage(stamp, catalog, now);
	if (state === "toReview" || state === "confirmed") {
		return { state, open, coverage };
	}
	if (coverage === null) {
		return { state: failed ? "unknown" : "listsLoading", open, coverage };
	}
	if (stamp === null || stamp !== version) {
		return { state: "checkAgain", open, coverage };
	}
	return {
		state: coverage.kind === "full" ? state : SHORT_OF_CLEAR[state],
		open,
		coverage,
	};
}

/** A customer with no review matches at all is clear. */
export function screeningSummaryFor(
	summaries: ReadonlyMap<string, ScreeningSummary>,
	customerId: string,
): ScreeningSummary {
	return summaries.get(customerId) ?? CLEAR;
}

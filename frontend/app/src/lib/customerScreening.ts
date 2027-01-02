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
import type { ReviewMatch } from "./api";
import {
	checkCoverage,
	type ListCoverage,
	type OlderMatches,
	olderMatches,
	searchedIds,
} from "./listCoverage";
import { isOpen } from "./reviewQueues";

/** What the matches alone say about a customer. */
export type MatchState = "clear" | "toReview" | "confirmed" | "cleared";

/**
 * What the row may claim. "clear" and "cleared" need positive proof: the last
 * check showed every match it found, it went through the lists in use now, they
 * are all the lists there are, and none of them is out of date. Short of that the
 * row says what is missing:
 *
 * - "moreToCheck": the matches shown are decided, but the check found more;
 * - "partial" / "partialCleared": a list was left out, or is out of date;
 * - "checkAgain": nobody checked the customer against the lists in use now, the
 *   way names are compared now;
 * - "checking": the same, and the check that puts it right is running;
 * - "listsLoading": the lists are not known yet;
 * - "unknown": the matches could not be read.
 */
export type ScreeningState =
	| MatchState
	| "moreToCheck"
	| "partial"
	| "partialCleared"
	| "checkAgain"
	| "checking"
	| "listsLoading"
	| "unknown";

export interface ScreeningSummary {
	readonly state: MatchState;
	/** Matches still waiting for a decision (PENDING or materially CHANGED). */
	readonly open: number;
	/** The matches the state speaks of: the open ones, or else the confirmed. */
	readonly matches: ReadonlyArray<ReviewMatch>;
}

const CLEAR: ScreeningSummary = { state: "clear", open: 0, matches: [] };

function summarize(matches: ReadonlyArray<ReviewMatch>): ScreeningSummary {
	const open = matches.filter(isOpen);
	if (open.length > 0) {
		return { state: "toReview", open: open.length, matches: open };
	}
	const confirmed = matches.filter(
		(match) => match.resolution_status === "TRUE_POSITIVE",
	);
	const state = confirmed.length > 0 ? "confirmed" : "cleared";
	return { state, open: 0, matches: confirmed };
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
	/** Why the last check found none of the open or confirmed matches itself. */
	readonly older: OlderMatches;
	/** Matches the last check found beyond the ones it could show. */
	readonly more: number;
	/** Nobody checked the customer against the lists in use now, the way names are
	 * compared now. */
	readonly due: boolean;
	/** The customer is due, and the check that puts it right is running. */
	readonly checking: boolean;
	/** What the last check went through; null while that cannot be said. */
	readonly coverage: ListCoverage | null;
}

/** The screening proof fields a customer row carries. */
export interface ScreeningProof {
	readonly customer_id: string;
	readonly screened_list_version: string | null;
	readonly matches_left_out: number;
}

/** The lists this device checks against, and every list the website offers. */
export interface ListsInUse {
	/** Stamp of the loaded lists; null while there are none. */
	readonly version: string | null;
	/** Null when the website's list of lists could not be read. */
	readonly catalog: ReadonlyArray<CatalogListInfo> | null;
	/** The engine could not start, so no check can be vouched for. */
	readonly failed: boolean;
	/** Customers are being compared with these lists at this moment. */
	readonly checking: boolean;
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
	{ version, catalog, failed, checking }: ListsInUse,
	now?: Date,
): ScreeningView {
	const stamp = customer.screened_list_version;
	const more = customer.matches_left_out;
	const due = isDue(stamp, version);
	const coverage =
		version === null || summaries === null
			? null
			: checkCoverage(stamp, catalog, now);
	const { state, open, matches } =
		summaries === null
			? CLEAR
			: screeningSummaryFor(summaries, customer.customer_id);
	const older = olderMatches(matches, searchedIds(stamp));
	const view = (shown: ScreeningState) => ({
		state: shown,
		open,
		older,
		more,
		due,
		checking: due && checking,
		coverage,
	});
	if (summaries === null) return view("unknown");
	if (state === "toReview" || state === "confirmed") return view(state);
	if (coverage === null) return view(failed ? "unknown" : "listsLoading");
	if (due) return view(checking ? "checking" : "checkAgain");
	if (more > 0) return view("moreToCheck");
	return view(coverage.kind === "full" ? state : SHORT_OF_CLEAR[state]);
}

/** Is `stamp` no proof against the lists in use? While those are not known, only
 * a customer without any proof is sure to need a check. */
export function isDue(stamp: string | null, version: string | null): boolean {
	return version === null ? stamp === null : stamp !== version;
}

/** Are the matches shown all decided, while the check found more? */
export function hasNextMatches({ more, open }: ScreeningView): boolean {
	return more > 0 && open === 0;
}

/** Would a check now tell more about this customer than the row does? */
export function needsCheck(view: ScreeningView): boolean {
	return view.due || hasNextMatches(view);
}

/** A customer with no review matches at all is clear. */
export function screeningSummaryFor(
	summaries: ReadonlyMap<string, ScreeningSummary>,
	customerId: string,
): ScreeningSummary {
	return summaries.get(customerId) ?? CLEAR;
}

/**
 * Which matches belong to which queue of the review page. The rows, the tabs, the
 * counters and the customers table all ask here, so none can disagree.
 */
import type { MatchTier, ReviewMatch, ReviewResolutionStatus } from "./api";

export type QueueView = "ALL" | "NEEDS_REVIEW" | "CHANGED";

/** What the reviewer asked to see; an empty string asks for nothing special. */
export interface ReviewFilter {
	readonly tier: MatchTier | "";
	readonly status: ReviewResolutionStatus | "";
	readonly view: QueueView;
}

const EVERYTHING: ReviewFilter = { tier: "", status: "", view: "ALL" };

/** The tabs, each as the filter it stands for. */
export const QUEUES = {
	ALL: EVERYTHING,
	NEEDS_REVIEW: { ...EVERYTHING, view: "NEEDS_REVIEW" },
	STRONG: { ...EVERYTHING, tier: "STRONG" },
	CHANGED: { ...EVERYTHING, view: "CHANGED" },
	CONFIRMED: { ...EVERYTHING, status: "TRUE_POSITIVE" },
	CLEARED: { ...EVERYTHING, status: "FALSE_POSITIVE" },
} as const satisfies Record<string, ReviewFilter>;

/** Somebody still has to decide: nobody has, or the facts changed since. */
export function isOpen(match: ReviewMatch): boolean {
	return (
		match.resolution_status === "PENDING" || match.review_state === "CHANGED"
	);
}

const SHOWN_IN: Readonly<Record<QueueView, (match: ReviewMatch) => boolean>> = {
	ALL: () => true,
	NEEDS_REVIEW: isOpen,
	CHANGED: (match) => match.review_state === "CHANGED",
};

export function belongsTo(
	match: ReviewMatch,
	{ tier, status, view }: ReviewFilter,
): boolean {
	return (
		(tier === "" || match.tier === tier) &&
		(status === "" || match.resolution_status === status) &&
		SHOWN_IN[view](match)
	);
}

export function isSameQueue(a: ReviewFilter, b: ReviewFilter): boolean {
	return a.tier === b.tier && a.status === b.status && a.view === b.view;
}

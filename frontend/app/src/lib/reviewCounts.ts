/**
 * The numbers on the Review page. The store counts them over every match, because
 * the table holds only the first ones.
 */
import { apiClient } from "./api";

export const NOTHING_COUNTED = {
	all: 0,
	needsReview: 0,
	strong: 0,
	confirmed: 0,
};

export type ReviewCounts = Readonly<typeof NOTHING_COUNTED>;

export async function reviewCounts(): Promise<ReviewCounts> {
	const [all, needsReview, strong, confirmed] = await Promise.all([
		apiClient.countReviewMatches({}),
		apiClient.countReviewMatches({ needsReview: true }),
		apiClient.countReviewMatches({ tier: "STRONG" }),
		apiClient.countReviewMatches({ resolution_status: "TRUE_POSITIVE" }),
	]);
	return { all, needsReview, strong, confirmed };
}

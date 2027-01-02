/**
 * The engine's one-line score summary, in words a visitor reads.
 *
 * The engine's `explanation` ("Match due to: strong vector similarity, alias
 * match" / "Low confidence match (score: 0.492)") is part of the parity-locked
 * scoring contract (frozen golden snapshot), so it is NOT reworded at the
 * source. This maps its fixed phrases to plain copy at render time. A phrase it
 * does not know passes through unchanged, so a future engine phrase is shown
 * as-is rather than dropped.
 */
import type { TFunction } from "i18next";
import type { ReviewMatch } from "../lib/api";
import { AND } from "../lib/coverageText";

const MATCHED_PREFIX = "Match due to: ";
const WEAK_PREFIX = "Low confidence match";

const PART_KEY: Readonly<Record<string, string>> = {
	"strong name match": "strongName",
	"strong vector similarity": "strongVector",
	"alias match": "alias",
	"DOB match": "dob",
	"country match": "country",
};

/** What the engine can say about the name, strongest first. One is enough for a reader. */
const NAME_PARTS = [
	"strong name match",
	"strong vector similarity",
	"alias match",
];

/**
 * Why a stored match is on the board. A listed name with every word of the
 * customer's is never a weak match, however low it scored.
 */
export function matchExplanation(
	{ explanation, named_as }: ReviewMatch,
	t: TFunction,
): string | null {
	if (named_as !== null && explanation?.startsWith(WEAK_PREFIX)) return null;
	return explanation ? plainExplanation(explanation, t) : null;
}

export function plainExplanation(explanation: string, t: TFunction): string {
	if (explanation.startsWith(WEAK_PREFIX)) {
		return t("dossier.explain.weak");
	}
	if (!explanation.startsWith(MATCHED_PREFIX)) {
		return explanation;
	}
	const parts = explanation.slice(MATCHED_PREFIX.length).split(", ");
	const strongest = NAME_PARTS.find((part) => parts.includes(part));
	const reasons = parts
		.filter((part) => part === strongest || !NAME_PARTS.includes(part))
		.map((part) => {
			const key = PART_KEY[part];
			return key === undefined ? part : t(`dossier.explain.parts.${key}`);
		});
	return t("dossier.explain.matched", { reasons: AND.format(reasons) });
}

/**
 * The reasons that can move the score. "Person or organisation" never can (its
 * weight is 0), because the app doesn't ask that question.
 */
export function countedReasons<R extends { readonly weight: number | null }>(
	reasons: ReadonlyArray<R>,
): ReadonlyArray<R> {
	return reasons.filter((reason) => reason.weight !== 0);
}

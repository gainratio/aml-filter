// Which matches to hand back when there are more than fit. The score alone must
// not choose: for "Ali Khamenei" twenty strangers score higher than the listed
// "Khamenei Ali Husseini", and a limit by score dropped him without a word.

import type { Match } from "./domain";

/** As many as a person can go through for one name before asking for more. */
export const SHORTLIST_SIZE = 20;

export interface Shortlist {
	readonly matches: ReadonlyArray<Match>;
	/** How many more there were. */
	readonly left_out: number;
}

/** Names that hold every typed word first, then the higher score. */
function closestFirst(a: Match, b: Match): number {
	const named =
		Number(b.named_as !== undefined) - Number(a.named_as !== undefined);
	return named === 0 ? b.score - a.score : named;
}

/** The `size` closest matches, beside every one a person already `decided`. */
export function shortlist(
	matches: ReadonlyArray<Match>,
	size: number,
	decided: ReadonlySet<string>,
): Shortlist {
	const open = matches
		.filter((match) => !decided.has(match.entity_id))
		.sort(closestFirst);
	const kept = matches.filter((match) => decided.has(match.entity_id));
	return {
		matches: [...kept, ...open.slice(0, size)].sort(closestFirst),
		left_out: Math.max(0, open.length - size),
	};
}

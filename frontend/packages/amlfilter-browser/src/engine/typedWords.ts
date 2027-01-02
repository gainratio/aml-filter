// Could this listed name be the one that was typed? The score cannot answer that:
// "Nicolas Maduro" scores 0.54 against "maduro moros nicolas", under the floor of
// every level, so a customer with that name was shown as clear. This asks it word
// by word. It decides only WHETHER a listed name is shown; the score still says how
// strong the match is.
//
// Customers were checked by the rule as it was on that day. Change what it lets
// through, and `NAME_RULE` in @amlfilter/workstation (`proof.ts`) has to go up, or
// nobody is checked again.

import { canonicalize } from "./normalize";

/** One shared word ("Maria") says too little, unless it is the whole listed name. */
const MIN_SHARED_WORDS = 2;

/**
 * Words that say what kind of company or ship it is, not which one. People leave
 * them out, add them or swap them. Spelled as `canonicalize` leaves them, so
 * "L.L.C." is "llc" and "S.A. de C.V." is "sa", "de" and "cv".
 */
const KIND_WORDS: ReadonlySet<string> = new Set(
	[
		"co coltd company corp corporation inc incorporated liability limited llc llp lp ltd plc private pte pty pvt",
		"ao cjsc closed joint jsc oao ojsc ooo open pao pjsc public stock zao",
		"ag bv cv de doo eood gmbh kft kg ltda nv ood rl sa sal sarl sas spa srl",
		"bhd dmcc est establishment fzc fzco fze sdn",
		"mt mv",
	].flatMap((line) => line.split(" ")),
);

/** The words of a name; a comma or a hyphen ends a word too. */
function wordsOf(name: string): ReadonlyArray<string> {
	return canonicalize(name.replaceAll(",", " "))
		.split(/[\s-]+/)
		.filter((word) => word !== "");
}

/** The words that are not `dropped`, or all of them when nothing else is left. */
function without(
	words: ReadonlyArray<string>,
	dropped: (word: string) => boolean,
): ReadonlyArray<string> {
	const kept = words.filter((word) => !dropped(word));
	return kept.length > 0 ? kept : words;
}

/** The words that tell one name from another: no kind of company, no initial. */
function tellingWords(words: ReadonlyArray<string>): ReadonlyArray<string> {
	const named = without(words, (word) => KIND_WORDS.has(word));
	return without(named, (word) => word.length === 1);
}

function countOf(word: string, words: ReadonlyArray<string>): number {
	return words.filter((other) => other === word).length;
}

/** Enough words were typed, and the listed name has each as often as typed. */
function holds(
	listed: ReadonlyArray<string>,
	typed: ReadonlyArray<string>,
): boolean {
	return (
		typed.length >= Math.min(MIN_SHARED_WORDS, listed.length) &&
		typed.every((word) => countOf(word, listed) >= countOf(word, typed))
	);
}

/**
 * A test to run over listed names: does this one hold every typed word, in any
 * order? It is asked twice, with the words as written and with only the telling
 * ones, so a surname such as "Ao" is never lost for looking like a company form.
 */
export function holdsEveryWordOf(typed: string): (listed: string) => boolean {
	const words = wordsOf(typed);
	const telling = tellingWords(words);
	// A name that fits holds this word either way. Looking for it as plain text
	// first rules out almost the whole list without cutting it into words.
	const longest = telling.reduce((a, b) => (b.length > a.length ? b : a), "");
	return (listed) => {
		if (!listed.includes(longest)) {
			return false;
		}
		const listedWords = wordsOf(listed);
		return (
			holds(listedWords, words) || holds(tellingWords(listedWords), telling)
		);
	};
}

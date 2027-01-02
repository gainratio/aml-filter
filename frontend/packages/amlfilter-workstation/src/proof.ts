// What a finished check proves: that a customer was compared with these lists, by
// this rule for names. A proof made by another rule proves nothing, so whoever has
// one is checked again. Older versions of the app write down the lists and no rule,
// so that also holds for everybody they checked, even after a step back to one.

/** Raise it whenever the app starts to let more names through, or fewer. The rule
 * itself is `typedWords.ts` in @amlfilter/browser. */
const NAME_RULE = "names-2";

const SEAL = `#${NAME_RULE}`;

/** What to write down after a check against the lists stamped `listVersion`. */
export function sealProof(listVersion: string): string {
	return `${listVersion}${SEAL}`;
}

/** The lists a written proof is about, or null when it proves nothing any more. */
export function readProof(written: string | null): string | null {
	return written?.endsWith(SEAL) ? written.slice(0, -SEAL.length) : null;
}

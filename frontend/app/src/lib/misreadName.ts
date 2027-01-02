/**
 * Names whose letters may be wrong. A program that takes UTF-8 for an old
 * Windows alphabet turns "Iván" into "IvÃ¡n"; one that cannot write a letter at
 * all leaves "Iv?n". Neither can be compared with a sanctions list.
 */

/** Every byte as the character that Windows-1252 shows for it. */
const WINDOWS_1252 = new TextDecoder("windows-1252").decode(
	Uint8Array.from({ length: 256 }, (_, byte) => byte),
);

/**
 * What a correctly written name does not have: control codes, signs such as
 * "¡", "¾" and "€", and the characters that misread Latin, Cyrillic and Hebrew
 * start with. Without this check "CAFFÈ–BAR" would count as misread, because its
 * bytes happen to be valid UTF-8 too.
 */
const MISREAD_SIGN =
	/[\u0080-\u009F¡-©¬-¶¸¹¼-¿€‚ƒ„…†‡ˆ‰‹•˜™›ÂÃÅÐÑ×]|Ä(?!\u00A0)|Èš/;

/** "NESTLÉ®" is written correctly: the sign belongs to the word in front of it. */
const SIGN_OF_ITS_OWN = /(\p{Lu}{2})[©®™…](?!\p{L})/gu;

/**
 * A letter that is gone for good: "Iv?n", "?uk", "Iv�n". Only at the end of a
 * word can a question mark be meant, as in "Guess? Inc.".
 */
const LOST_LETTER =
	/(?:^|[^\p{L}\p{N}])\?|\?[\p{L}?]|[\uFFFD\u0080-\u009F]|ï¿½/u;

/** A letter or an accent of Greek, Cyrillic, Hebrew, Arabic or their neighbours. */
const OTHER_ALPHABET = String.raw`(?=[\u0370-\u07FF])[\p{L}\p{M}]`;

/**
 * What no language writes. Two letters of an old alphabet can be valid UTF-8 for
 * it: "SPÓŁKA" becomes "SPӣKA", "KRÍŽ" "KR͎" and "ANDRÉ’S" "ANDRɒS".
 */
const ODD_WORD = new RegExp(
	[
		// Letters of two alphabets side by side.
		String.raw`\p{Script=Latin}${OTHER_ALPHABET}`,
		String.raw`${OTHER_ALPHABET}\p{Script=Latin}`,
		// An accent that fits no letter.
		String.raw`[\u0300-\u036F]`,
		// A phonetic sign among capitals.
		String.raw`\p{Lu}{2}[\u0250-\u02AF]`,
	].join("|"),
	"u",
);

/** As many names as a person takes in at a glance. */
const NAMES_TO_SHOW = 3;

function byteOf(character: string): number {
	const code = character.charCodeAt(0);
	return code < 256 ? code : WINDOWS_1252.indexOf(character);
}

/** True when a letter of the name is gone, so that nobody can turn it back. */
export function hasLostLetter(name: string): boolean {
	return LOST_LETTER.test(name);
}

/** True when a word in the text can only come from the wrong alphabet, or a typing mistake. */
export function hasOddWord(text: string): boolean {
	return ODD_WORD.test(text.normalize("NFC"));
}

/** The text as it was first written, or null unless all of it can be turned back exactly. */
function reread(text: string): string | null {
	const looksMisread = MISREAD_SIGN.test(text.replace(SIGN_OF_ITS_OWN, "$1"));
	const bytes = Array.from(text, byteOf);
	if (!looksMisread || bytes.includes(-1)) return null;
	try {
		const original = new TextDecoder("utf-8", { fatal: true }).decode(
			Uint8Array.from(bytes),
		);
		// Some names went through this twice.
		const first = reread(original) ?? original;
		return hasLostLetter(first) ? null : first;
	} catch {
		return null;
	}
}

/**
 * The name as it was first written, or null when nothing in it was misread. In
 * "JosÃ© García", which two programs wrote, only the first word is turned back.
 */
export function rereadName(name: string): string | null {
	const whole = reread(name);
	if (whole !== null) return whole;
	const words = name.split(" ").map((word) => reread(word) ?? word);
	const original = words.join(" ");
	return original === name ? null : original;
}

/**
 * A few names to ask about when the letters of a file had to be guessed: the odd
 * ones, or else those that add the most letters beyond A to Z. "Öztürk" looks
 * right in a Turkish file that was read as a Western one; "Ayþe" gives it away.
 */
export function namesThatShowTheLetters(
	names: ReadonlyArray<string>,
): ReadonlyArray<string> {
	const odd = names.filter(hasOddWord);
	const candidates = odd.length > 0 ? odd : names;
	const shown: string[] = [];
	const newLetters = (name: string) =>
		new Set(
			name.match(/\P{ASCII}/gu)?.filter((l) => !shown.join("").includes(l)),
		).size;
	while (shown.length < NAMES_TO_SHOW) {
		const best = candidates.reduce(
			(a, b) => (newLetters(b) > newLetters(a) ? b : a),
			"",
		);
		if (newLetters(best) === 0) break;
		shown.push(best);
	}
	return shown;
}

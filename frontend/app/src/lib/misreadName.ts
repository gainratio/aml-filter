/**
 * Names whose letters may be wrong. A program that takes UTF-8 for an old
 * Windows alphabet turns "Iván" into "IvÃ¡n"; one that cannot write a letter at
 * all leaves "Iv?n". Neither can be compared with a sanctions list.
 */

const ALL_BYTES = Uint8Array.from({ length: 256 }, (_, byte) => byte);

/**
 * What a program may take UTF-8 for: Latin-1, an alphabet of Windows before
 * Unicode, or that of a Mac. Each is the 256 characters it shows. When several
 * explain a name, the first one counts. So the Baltic alphabet (1257) stands
 * before the Central European one (1250): "Ć\u00AD" is "í" in the one, and a
 * letter of no name in the other.
 */
const OLD_ALPHABETS = [
	String.fromCharCode(...ALL_BYTES),
	...[
		"windows-1252",
		"windows-1254",
		"windows-1257",
		"windows-1250",
		"windows-1258",
		"windows-1251",
		"windows-1253",
		"windows-1255",
		"windows-1256",
		"macintosh",
	].map((name) => new TextDecoder(name).decode(ALL_BYTES)),
];

/**
 * What a misread name has and a correct one has not. Without this check
 * "CAFFÈ–BAR" would count as misread, because its bytes happen to be valid UTF-8.
 */
const MISREAD_SIGN = new RegExp(
	[
		// Control codes, and signs such as "¡", "¾", "€" and, from a Mac, "√".
		String.raw`[\u0080-\u009F¡-©¬-¶¸¹¼-¿€‚ƒ„…†‡ˆ‰‹•˜™›ˇ˝√≈]`,
		// The two halves of a Latin, Cyrillic or Hebrew letter, as the West sees them.
		String.raw`[ÂÃÅÐÑ×]\P{ASCII}|Ä[^\p{ASCII}\u00A0]|Èš`,
		// Those of a Latin letter farther east. "PĂŞCAN" is a correct name.
		String.raw`Ĺ\P{ASCII}|[ĂĆ](?!Ş)[^\P{L}\p{ASCII}]`,
	].join("|"),
	"u",
);

/** "NESTLÉ®" is written correctly: the sign belongs to the word in front of it. */
const SIGN_OF_ITS_OWN = /(\p{Lu}{2})[©®™…](?!\p{L})/gu;

/**
 * A letter that is gone for good: "Iv?n", "?uk", "Iv�n". Only at the end of a
 * word can a question mark be meant, as in "Guess? Inc.".
 */
const LOST_LETTER =
	/(?:^|[^\p{L}\p{N}])\?|\?[\p{L}?]|[\uFFFD\p{Co}\u0080-\u009F]/u;

/** "RaĨkauskas" for "Račkauskas": a capital inside a word shows the wrong alphabet. */
const CAPITAL_INSIDE = /\p{Ll}[^\P{Lu}A-Z]/u;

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

/** The sign that stands for a letter nobody can tell. */
const UNREADABLE = "\uFFFD";

/** As many names as a person takes in at a glance. */
const NAMES_TO_SHOW = 3;

/** True when a letter of the name is gone, so that nobody can turn it back. */
export function hasLostLetter(name: string): boolean {
	return LOST_LETTER.test(name);
}

/** True when a word in the text can only come from the wrong alphabet, or a typing mistake. */
export function hasOddWord(text: string): boolean {
	return ODD_WORD.test(text.normalize("NFC"));
}

/** The text whose UTF-8 a program showed as `seen`, or null if there is none. */
function utf8Behind(seen: string, alphabet: string): string | null {
	const bytes = Array.from(seen, (character) => alphabet.indexOf(character));
	if (bytes.includes(-1)) return null;
	try {
		const utf8 = new TextDecoder("utf-8", { fatal: true });
		return utf8.decode(Uint8Array.from(bytes));
	} catch {
		return null;
	}
}

function looksMisread(text: string): boolean {
	return (
		MISREAD_SIGN.test(text.replace(SIGN_OF_ITS_OWN, "$1")) ||
		CAPITAL_INSIDE.test(text) ||
		hasOddWord(text)
	);
}

/** The text as it was first written, or null unless all of it can be turned back exactly. */
function reread(text: string): string | null {
	if (!looksMisread(text) || text.includes(UNREADABLE)) return null;
	const originals = OLD_ALPHABETS.flatMap(
		(alphabet) => utf8Behind(text, alphabet) ?? [],
	);
	const original =
		originals.find((name) => !CAPITAL_INSIDE.test(name)) ?? originals[0];
	if (original === undefined) return null;
	// Some names went through this twice.
	return reread(original) ?? original;
}

/**
 * The name as it was first written, which is the same name unless it was
 * misread. In "JosÃ© García", which two programs wrote, only the first word is
 * turned back. Where that fails for a word, the name has a "�" in its place.
 */
export function rereadName(name: string): string {
	const whole = reread(name);
	if (whole !== null) return whole;
	const words = name.split(" ");
	const originals = words.map(reread);
	if (originals.every((original) => original === null)) return name;
	return words
		.map((word, n) => originals[n] ?? (looksMisread(word) ? UNREADABLE : word))
		.join(" ");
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

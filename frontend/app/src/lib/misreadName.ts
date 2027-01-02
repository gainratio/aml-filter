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
 * Characters that a correctly written name does not have: control codes, signs
 * such as "¡", "¾" and "€", and the capitals that misread Latin and Cyrillic
 * start with. Without this check "KRÍŽ" would count as misread, because its
 * bytes happen to be valid UTF-8 too.
 */
const MISREAD_SIGN =
	/[\u0080-\u009F¡-©¬-¶¸¹¼-¿€‚ƒ„…†‡ˆ‰‹•˜™›ÂÃÅÐÑ]|Ä(?!\u00A0)/;

const LOST_LETTER = /[?\uFFFD\u0080-\u009F]/;

/** As many names as a person takes in at a glance. */
const NAMES_TO_SHOW = 3;

function byteOf(character: string): number {
	const code = character.charCodeAt(0);
	return code < 256 ? code : WINDOWS_1252.indexOf(character);
}

/** The name as it was first written, or null unless it can be turned back exactly. */
export function rereadName(name: string): string | null {
	const bytes = Array.from(name, byteOf);
	if (!MISREAD_SIGN.test(name) || bytes.includes(-1)) return null;
	try {
		const original = new TextDecoder("utf-8", { fatal: true }).decode(
			Uint8Array.from(bytes),
		);
		return original === name ? null : original;
	} catch {
		return null;
	}
}

/** True when a letter is gone for good: a "?", a "�" or a control code stands there. */
export function hasLostLetter(name: string): boolean {
	return LOST_LETTER.test(name);
}

/**
 * A few names to ask about when the letters of a file had to be guessed. Each
 * adds as many letters beyond A to Z as it can: "Öztürk" looks right in a
 * Turkish file that was read as a Western one, and only "Ayþe" gives it away.
 */
export function namesThatShowTheLetters(
	names: ReadonlyArray<string>,
): ReadonlyArray<string> {
	const shown: string[] = [];
	const newLetters = (name: string) =>
		new Set(
			name.match(/\P{ASCII}/gu)?.filter((l) => !shown.join("").includes(l)),
		).size;
	while (shown.length < NAMES_TO_SHOW) {
		const best = names.reduce(
			(a, b) => (newLetters(b) > newLetters(a) ? b : a),
			"",
		);
		if (newLetters(best) === 0) break;
		shown.push(best);
	}
	return shown;
}

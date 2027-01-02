/**
 * Dates without a time, such as a birthday. They are the same day everywhere,
 * so they never pass through the computer's own time zone: in California that
 * would turn 14 March into 13 March.
 */

/** The app ships in English only; this fixes "4 March 1980". */
const IN_WORDS = new Intl.DateTimeFormat("en-GB", {
	dateStyle: "long",
	timeZone: "UTC",
});

/** "1980-03-04" as "4 March 1980". */
export function dateInWords(iso: string): string {
	return IN_WORDS.format(new Date(iso));
}

/**
 * Dates without a time, kept as "1980-03-04" from the file to the screen.
 *
 * They never pass through the computer's own time zone: east of London that
 * turned 4 March into 3 March. A date that can mean two different days is never
 * guessed: the other dates in its column settle the order, or a person does.
 */

/** Which short number comes first in "04/03/1980". */
export type DateOrder = "dayFirst" | "monthFirst";

/** One date from the file, and the two different days it can mean. */
export interface UnclearDate extends Readonly<Record<DateOrder, string>> {
	readonly text: string;
}

type Readings = Readonly<Record<DateOrder, string | null>>;

const TIME = String.raw`(?:[T ]\d{1,2}:\d{2}.*)?$`;
const YEAR_FIRST = new RegExp(
	String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})${TIME}`,
);
const YEAR_LAST = new RegExp(
	String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})${TIME}`,
);
const SHORT_YEAR = new RegExp(
	String.raw`^(\d{1,2}[-/.]\d{1,2}[-/.])(\d{2})(?=${TIME})`,
);

/** The app ships in English only; this fixes "4 March 1980". */
const IN_WORDS = new Intl.DateTimeFormat("en-GB", {
	dateStyle: "long",
	timeZone: "UTC",
});

/** The day as "1980-03-04", or null when the calendar has no such day. */
function calendarDay(year: string, month: string, day: string): string | null {
	const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
	const date = new Date(iso);
	const exists =
		!Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso);
	return exists ? iso : null;
}

function readings(text: string): Readings {
	const [, year = "", month = "", day = ""] = YEAR_FIRST.exec(text) ?? [];
	if (year !== "") {
		const only = calendarDay(year, month, day);
		return { dayFirst: only, monthFirst: only };
	}
	const [, first = "", second = "", last = ""] = YEAR_LAST.exec(text) ?? [];
	return {
		dayFirst: calendarDay(last, second, first),
		monthFirst: calendarDay(last, first, second),
	};
}

/**
 * The day a text means, or null when it is no date. `order` decides only where
 * both orders give a real day; without one such a date stays unread.
 */
export function readDate(text: string, order: DateOrder | null): string | null {
	const days = readings(text);
	if (days.dayFirst === null || days.monthFirst === null) {
		return days.dayFirst ?? days.monthFirst;
	}
	if (days.dayFirst === days.monthFirst) return days.dayFirst;
	return order === null ? null : days[order];
}

/** The order that a date like "31/12/1971" gives away, or null when it fits both or none. */
export function orderProvenBy(text: string): DateOrder | null {
	const { dayFirst, monthFirst } = readings(text);
	if ((dayFirst === null) === (monthFirst === null)) return null;
	return dayFirst === null ? "monthFirst" : "dayFirst";
}

/** The two different days a date like "03/04/1971" can mean, or null for any other text. */
export function twoMeaningsOf(text: string): UnclearDate | null {
	const { dayFirst, monthFirst } = readings(text);
	if (dayFirst === null || monthFirst === null) return null;
	return dayFirst === monthFirst ? null : { text, dayFirst, monthFirst };
}

/** Today on the calendar of the person at the screen, as "2027-01-31". */
function today(): string {
	const now = new Date();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	return `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * The birth date "4/3/80" as "4/3/1980": Excel on a Mac writes years with two
 * digits. Nobody is born in the future, so the year lies in the last hundred.
 */
export function withFullYear(text: string): string {
	return text.replace(SHORT_YEAR, (written, dayAndMonth, year) => {
		const inThisCentury = `${dayAndMonth}20${year}`;
		const days = Object.values(readings(inThisCentury)).filter(Boolean);
		if (days.length === 0) return written;
		const isToCome = days.some((day) => day !== null && day > today());
		return isToCome ? `${dayAndMonth}19${year}` : inThisCentury;
	});
}

/** "1980-03-04" as "4 March 1980". */
export function dateInWords(iso: string): string {
	return IN_WORDS.format(new Date(iso));
}

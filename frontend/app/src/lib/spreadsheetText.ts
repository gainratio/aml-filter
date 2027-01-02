/**
 * A spreadsheet file as the text a person sees in it: 00123 stays 00123, and a
 * name keeps its letters. A name or number that changes on the way is never
 * found. A CSV is split here; SheetJS reads the formats of Excel, and its own
 * guesses about numbers and dates stay out.
 */
import type { CellObject, ParsingOptions } from "xlsx";
import { hasOddWord } from "./misreadName";

type SheetJs = typeof import("xlsx");
type Grid = ReadonlyArray<ReadonlyArray<string>>;
export type SpreadsheetKind = "csv" | "xls" | "xlsx";

/** One filled row below the titles: its number in the sheet, its cells from left to right. */
export interface SheetRow {
	readonly rowNumber: number;
	readonly cells: ReadonlyArray<string>;
}

export interface SheetText {
	/** What the first filled row calls the columns. */
	readonly titles: ReadonlyArray<string>;
	readonly rows: ReadonlyArray<SheetRow>;
	/** True when the file does not say which alphabet its letters are from. */
	readonly lettersGuessed: boolean;
}

/** Why a file can't be taken, in words for the person who chose it. */
export class Refusal extends Error {}

export const UNREADABLE_LETTERS =
	"We can't read the letters in this file, so nothing was imported. Save it again as an Excel workbook (.xlsx) or as “CSV UTF-8”, then import that file.";

/** One import is checked in one go, which takes minutes for this many people. */
const MAX_ROWS = 5_000;
/** The app reads six columns; a real customer list has a few dozen at most. */
const MAX_COLUMNS = 64;

/** Spreadsheets keep 15 digits of a number, so from here on some may be lost. */
const FIRST_INEXACT_NUMBER = 1e15;
/** For an error that is newer than SheetJS. */
const UNKNOWN_ERROR = "#ERROR!";

const READ_OPTIONS: ParsingOptions = {
	type: "array",
	dense: true,
	cellDates: true,
	// `cellText` below shows the numbers. SheetJS refuses a whole file when it
	// has to show the common date format "dd.mm.yyyy" itself.
	cellText: false,
	cellNF: true,
	cellFormula: false,
	cellHTML: false,
	cellStyles: false,
	bookVBA: false,
	WTF: true,
};

/** The text of bytes that can be UTF-8 or marked UTF-16, or else null. */
function unicodeText(bytes: Uint8Array): string | null {
	const [first, second] = bytes;
	const isLittleEndian = first === 0xff && second === 0xfe;
	const isBigEndian = first === 0xfe && second === 0xff;
	const utf16 = isLittleEndian ? "utf-16le" : "utf-16be";
	const encoding = isLittleEndian || isBigEndian ? utf16 : "utf-8";
	try {
		const decoder = new TextDecoder(encoding, { fatal: true, ignoreBOM: true });
		return decoder.decode(bytes);
	} catch {
		return null;
	}
}

/**
 * The text of a CSV file. A file from an old alphabet does not say which one;
 * the Western one is the best guess, and only a person can tell if it is right.
 */
function csvText(buffer: ArrayBuffer): { text: string; guessed: boolean } {
	const bytes = new Uint8Array(buffer);
	const unicode = unicodeText(bytes);
	const text = unicode ?? new TextDecoder("windows-1252").decode(bytes);
	// A control code stands for a byte to which the guess gives no letter.
	const unreadable = unicode === null ? /[\0\u0080-\u009F]/ : /\0/;
	if (unreadable.test(text)) throw new Refusal(UNREADABLE_LETTERS);
	const isMarked = text.startsWith("\uFEFF");
	return {
		text: isMarked ? text.slice(1) : text,
		guessed: unicode === null || (!isMarked && hasOddWord(text)),
	};
}

/**
 * The sign between the columns, which the titles show. Names are no help: in a
 * file with semicolons, "García López, José, Dr." stands without quotes.
 */
function columnSeparator(text: string): string {
	const titles = /^.*[,;\t|].*$/m.exec(text)?.[0].replace(/"[^"]*"/g, "") ?? "";
	const columns = (sign: string) => titles.split(sign).length;
	return [",", ";", "\t", "|"].reduce((a, b) =>
		columns(b) > columns(a) ? b : a,
	);
}

/**
 * The cells of a CSV, row by row. A quotation mark that is never closed stays an
 * ordinary sign; SheetJS would read all the rows after it as one long cell.
 */
function csvGrid(text: string): Grid {
	const separator = columnSeparator(text);
	const cell = new RegExp(
		String.raw`(?: *"([^"]*(?:""[^"]*)*)" *|([^${separator}\r\n]*))([${separator}]|\r\n?|\n|$)`,
		"gy",
	);
	const grid: string[][] = [[]];
	// Excel does not show a first line such as "sep=;" as a row.
	const rows = text.replace(/^sep=.(?:\r\n?|\n)/, "");
	for (const [, quoted, plain = "", end] of rows.matchAll(cell)) {
		grid.at(-1)?.push(tidy(quoted?.replaceAll('""', '"') ?? plain));
		if (end !== separator) grid.push([]);
	}
	return grid;
}

/**
 * The text without the blanks around it, and without the ="…" that some
 * programs put into a CSV to keep the zeros of 00123. A no-break space stays: in
 * a misread "MILOŠ" it is the second half of the last letter.
 */
function tidy(text: string): string {
	return text
		.replace(/^[^\S\u00A0]+|[^\S\u00A0]+$/g, "")
		.replace(/^="(.*)"$/, "$1");
}

/** Excel 95 and older write letters in the alphabet of their own computer. */
function isBeforeExcel97(xlsx: SheetJs, buffer: ArrayBuffer): boolean {
	const parts = xlsx.CFB.read(new Uint8Array(buffer), { type: "array" });
	return xlsx.CFB.find(parts, "/Workbook") === null;
}

function numberText(xlsx: SheetJs, cell: CellObject, value: number): string {
	if (Math.abs(value) >= FIRST_INEXACT_NUMBER) {
		return value.toExponential().toUpperCase();
	}
	const shown = xlsx.utils.format_cell(cell);
	return shown.includes("E+") ? String(value) : shown;
}

/** What a person sees in the cell, with a date as "1980-03-04". */
function cellText(xlsx: SheetJs, cell: CellObject | undefined): string {
	const value = cell?.v;
	if (cell?.t === "e") return xlsx.utils.format_cell(cell) || UNKNOWN_ERROR;
	if (cell === undefined || value === undefined) return "";
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	if (typeof value === "number") return numberText(xlsx, cell, value);
	return tidy(String(value));
}

/** The cells of a workbook's only sheet, row by row, each to its last filled cell. */
function workbookGrid(xlsx: SheetJs, buffer: ArrayBuffer): Grid {
	const { SheetNames, Sheets } = xlsx.read(buffer, READ_OPTIONS);
	if (SheetNames.length > 1)
		throw new Refusal(
			"This file has more than one sheet. Keep only the sheet with your customers.",
		);
	const rows = Sheets[SheetNames[0] ?? ""]?.["!data"] ?? [];
	return Array.from(rows, (row) => {
		const texts = Array.from(row ?? [], (cell) => cellText(xlsx, cell));
		while (texts.at(-1) === "") texts.pop();
		return texts;
	});
}

/** The rows without the separator that some programs put after each of them, but not after the titles. */
function withoutLastSeparator(
	rows: ReadonlyArray<SheetRow>,
	columns: number,
): ReadonlyArray<SheetRow> {
	const hasOneMore = ({ cells }: SheetRow) =>
		cells.length === columns + 1 && cells[columns] === "";
	// In a single row the extra separator may as well stand inside a name.
	return rows.length > 1 && rows.every(hasOneMore)
		? rows.map((row) => ({ ...row, cells: row.cells.slice(0, columns) }))
		: rows;
}

/** The first row that holds anything has the titles; the filled rows follow. */
function tableIn(grid: Grid): Pick<SheetText, "titles" | "rows"> {
	const isFilled = (cells: ReadonlyArray<string>) =>
		cells.some((text) => text.trim() !== "");
	const titleRow = grid.findIndex(isFilled);
	const titles = grid[titleRow] ?? [];
	const rows = grid.flatMap((cells, index) =>
		index > titleRow && isFilled(cells)
			? [{ rowNumber: index + 1, cells }]
			: [],
	);
	if (titles.length > MAX_COLUMNS)
		throw new Refusal(
			`This file has more than ${MAX_COLUMNS} columns. Delete the ones you don't need.`,
		);
	if (rows.length > MAX_ROWS)
		throw new Refusal(
			`This file has more than ${MAX_ROWS.toLocaleString("en-US")} rows. Split it.`,
		);
	return { titles, rows: withoutLastSeparator(rows, titles.length) };
}

/** The titles and filled rows of a file. Throws a `Refusal`, or whatever SheetJS throws. */
export async function readSpreadsheet(
	buffer: ArrayBuffer,
	kind: SpreadsheetKind,
): Promise<SheetText> {
	if (kind === "csv") {
		const { text, guessed } = csvText(buffer);
		return { ...tableIn(csvGrid(text)), lettersGuessed: guessed };
	}
	const xlsx = await import("xlsx");
	return {
		...tableIn(workbookGrid(xlsx, buffer)),
		lettersGuessed: kind === "xls" && isBeforeExcel97(xlsx, buffer),
	};
}

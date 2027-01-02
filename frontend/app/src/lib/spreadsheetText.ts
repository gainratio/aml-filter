/**
 * A spreadsheet file as the text a person sees in it.
 *
 * SheetJS reads the file format. Its guesses stay out: it would take 00123 for
 * the number 123, 10-12 for a day in October and UTF-8 for an old Windows
 * alphabet, and a name or number that changes on the way is never found.
 */
import type { CellObject, ParsingOptions, WorkBook, WorkSheet } from "xlsx";

type SheetJs = typeof import("xlsx");
export type SpreadsheetKind = "csv" | "xls" | "xlsx";

/** One filled row below the titles: its number in the sheet, its cells by title. */
export interface SheetRow {
	readonly rowNumber: number;
	readonly cells: Readonly<Record<string, string>>;
}

export interface SheetText {
	readonly rows: ReadonlyArray<SheetRow>;
	/** True when the file does not say which alphabet its letters are from. */
	readonly lettersGuessed: boolean;
}

export const UNREADABLE_LETTERS =
	"We can't read the letters in this file, so nothing was imported. Save it again as an Excel workbook (.xlsx) or as “CSV UTF-8”, then import that file.";

/** One import is checked in one go, which takes minutes for this many people. */
const MAX_ROWS = 5_000;
/** The app reads six columns; a real customer list has a few dozen at most. */
const MAX_COLUMNS = 64;

/** Spreadsheets keep 15 digits of a number, so from here on some may be lost. */
const FIRST_INEXACT_NUMBER = 1e15;

const READ_OPTIONS: ParsingOptions = {
	dense: true,
	raw: true,
	cellDates: true,
	UTC: true,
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

/** The text of bytes that can only be UTF-8 or marked UTF-16, or else null. */
function certainText(bytes: Uint8Array): string | null {
	const [first, second] = bytes;
	const isLittleEndian = first === 0xff && second === 0xfe;
	const isBigEndian = first === 0xfe && second === 0xff;
	const utf16 = isLittleEndian ? "utf-16le" : "utf-16be";
	const encoding = isLittleEndian || isBigEndian ? utf16 : "utf-8";
	try {
		return new TextDecoder(encoding, { fatal: true }).decode(bytes);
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
	const certain = certainText(bytes);
	const guessed = certain === null;
	const text = certain ?? new TextDecoder("windows-1252").decode(bytes);
	// A control code stands for a byte to which the guess gives no letter.
	const unreadable = guessed ? /[\0\u0080-\u009F]/ : /\0/;
	if (unreadable.test(text)) throw new Error(UNREADABLE_LETTERS);
	// SheetJS takes a text that starts with one of these words for another kind
	// of file. With a byte-order mark in front of it, it stays a CSV.
	const isMistaken = /^(?:ID|TABLE)/.test(text);
	return { text: isMistaken ? `\uFEFF${text}` : text, guessed };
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
	if (cell === undefined || value === undefined || cell.t === "e") return "";
	if (value instanceof Date) return value.toISOString().slice(0, 10);
	if (typeof value === "number") return numberText(xlsx, cell, value);
	// Some programs write ="00123" into a CSV to keep the zeros.
	return String(value)
		.trim()
		.replace(/^="(.*)"$/, "$1");
}

function onlySheet(workbook: WorkBook): WorkSheet {
	const [name, ...others] = workbook.SheetNames;
	if (name === undefined) throw new Error("Workbook has no worksheets");
	if (others.length > 0) throw new Error("Use a workbook with one worksheet");
	const sheet = workbook.Sheets[name];
	if (!sheet) throw new Error("Workbook worksheet is unreadable");
	return sheet;
}

/** The rows that hold anything, below the first of them, which has the titles. */
function filledRows(xlsx: SheetJs, sheet: WorkSheet): SheetRow[] {
	const grid = Array.from(sheet["!data"] ?? [], (row) => row ?? []);
	const isFilled = (row: ReadonlyArray<CellObject>) =>
		row.some((cell) => cellText(xlsx, cell) !== "");
	const titleRow = grid.findIndex(isFilled);
	const titles = Array.from(grid[titleRow] ?? [], (cell) =>
		cellText(xlsx, cell),
	);
	if (new Set(titles).size > MAX_COLUMNS)
		throw new Error(`Workbook exceeds the ${MAX_COLUMNS}-column safety limit`);
	return grid.flatMap((row, index) => {
		if (index <= titleRow || !isFilled(row)) return [];
		const cells: Record<string, string> = {};
		titles.forEach((title, column) => {
			cells[title] ??= cellText(xlsx, row[column]);
		});
		return [{ rowNumber: index + 1, cells }];
	});
}

/** The filled rows of a customer file, or an error that says why it is refused. */
export async function readSpreadsheet(
	buffer: ArrayBuffer,
	kind: SpreadsheetKind,
): Promise<SheetText> {
	const xlsx = await import("xlsx");
	const csv = kind === "csv" ? csvText(buffer) : null;
	const readTo = (sheetRows: number) => {
		const options = { ...READ_OPTIONS, sheetRows };
		const workbook =
			csv === null
				? xlsx.read(buffer, { ...options, type: "array" })
				: xlsx.read(csv.text, {
						...options,
						type: "string",
						FS: columnSeparator(csv.text),
					});
		return filledRows(xlsx, onlySheet(workbook));
	};
	// One row too many is enough to refuse a file without reading all of it.
	// Blank rows use up that limit too, and nothing says what follows them.
	const firstRows = readTo(MAX_ROWS + 2);
	const rows = firstRows.length > MAX_ROWS ? firstRows : readTo(0);
	if (rows.length > MAX_ROWS)
		throw new Error(
			`Workbook exceeds the ${MAX_ROWS.toLocaleString("en-US")}-row safety limit`,
		);
	const isGuess = kind === "xls" && isBeforeExcel97(xlsx, buffer);
	return { rows, lettersGuessed: csv?.guessed ?? isGuess };
}

/**
 * The rows that an import left out, as a file of their own: the person's columns
 * as they came, and in the last one why the row stayed out. They correct it in
 * their spreadsheet program and import it; the reasons are not read back.
 */
import type { CellObject } from "xlsx";
import type { LeftOutRow } from "./customerRow";
import { workbookFile } from "./customerTransfer";
import type { SheetText } from "./spreadsheetText";

const REASON_TITLE = "Why it was left out";

/** A cell for text, also when it is empty: 00123 keeps its zeros when somebody types it. */
function textCell(text: string): CellObject {
	return { t: "s", v: text, z: "@" };
}

export async function createLeftOutFile(
	{ titles, rows }: SheetText,
	leftOut: ReadonlyArray<LeftOutRow>,
): Promise<Blob> {
	const reasons = new Map(leftOut.map((row) => [row.rowNumber, row.message]));
	const lines = rows.flatMap(({ rowNumber, cells }) => {
		const reason = reasons.get(rowNumber);
		return reason === undefined ? [] : [{ cells, last: reason }];
	});
	const table = [{ cells: titles, last: REASON_TITLE }, ...lines];
	const width = Math.max(...table.map(({ cells }) => cells.length));
	const xlsx = await import("xlsx");
	const sheet = xlsx.utils.aoa_to_sheet(
		table.map(({ cells, last }) => [
			...Array.from({ length: width }, (_, n) => textCell(cells[n] ?? "")),
			textCell(last),
		]),
	);
	return workbookFile(xlsx, sheet, "Left out");
}

/** "customers.csv" as "customers-left-out.xlsx", and that name as itself. */
export function leftOutFileName(own: string): string {
	return `${own.replace(/(?:-left-out)?\.\w+$/, "")}-left-out.xlsx`;
}

/** The sheet without the reasons that an earlier import wrote into it. */
export function withoutReasons(sheet: SheetText): SheetText {
	const reasons = sheet.titles.indexOf(REASON_TITLE);
	if (reasons < 0) return sheet;
	const own = (cells: ReadonlyArray<string>) =>
		cells.filter((_, column) => column !== reasons);
	return {
		...sheet,
		titles: own(sheet.titles),
		rows: sheet.rows.map((row) => ({ ...row, cells: own(row.cells) })),
	};
}

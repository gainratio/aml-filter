/**
 * Reads the customer file that a person chose, in a Worker so that the page
 * stays usable, or says in one sentence why the file can't be taken.
 */
import { type CustomerColumns, columnsOf } from "./customerColumns";
import { withoutReasons } from "./leftOutFile";
import {
	Refusal,
	readSpreadsheet,
	type SheetText,
	type SpreadsheetKind,
} from "./spreadsheetText";

/** Many times the size of a list with the 5,000 customers that fit one import. */
const MAX_MEGABYTES = 10;
/** Far more than the largest file takes; after that something is wrong with it. */
const TIMEOUT_MS = 30_000;
const UNREADABLE_FILE =
	"We can't open this file. Save it in Excel as .xlsx, without a password.";

/** How a file of each kind starts. Web shops also call a web page or a text ".xls". */
const FIRST_BYTES: Readonly<Record<SpreadsheetKind, ReadonlyArray<number>>> = {
	csv: [],
	xls: [0xd0, 0xcf, 0x11, 0xe0],
	xlsx: [0x50, 0x4b],
};

/** A file that has customers in it, and where each of their fields stands. */
export interface CustomerSheet extends SheetText {
	readonly columns: CustomerColumns;
}

/** What the Worker sends back. */
export type FileAnswer =
	| { readonly sheet: CustomerSheet }
	| { readonly refusal: string };

function kindOf(fileName: string, buffer: ArrayBuffer): SpreadsheetKind {
	const ending = fileName.toLowerCase().split(".").pop();
	if (ending !== "csv" && ending !== "xls" && ending !== "xlsx")
		throw new Refusal("Use a .csv, .xls, or .xlsx file");
	const bytes = new Uint8Array(buffer);
	if (FIRST_BYTES[ending].some((byte, index) => bytes[index] !== byte))
		throw new Refusal(UNREADABLE_FILE);
	return ending;
}

async function customerSheetIn(file: File): Promise<CustomerSheet> {
	if (file.size > MAX_MEGABYTES * 1024 * 1024)
		throw new Refusal(
			`This file is larger than ${MAX_MEGABYTES} MB. Split it.`,
		);
	const buffer = await file.arrayBuffer();
	const sheet = withoutReasons(
		await readSpreadsheet(buffer, kindOf(file.name, buffer)),
	);
	if (sheet.rows.length === 0)
		throw new Refusal("There are no customers in this file.");
	return { ...sheet, columns: columnsOf(sheet) };
}

/** Reads the file right here. Whatever SheetJS stumbles over becomes our own sentence. */
export async function openCustomerFile(file: File): Promise<CustomerSheet> {
	try {
		return await customerSheetIn(file);
	} catch (cause) {
		if (cause instanceof Refusal) throw cause;
		throw new Refusal(UNREADABLE_FILE, { cause });
	}
}

export function readCustomerFile(file: File): Promise<CustomerSheet> {
	if (typeof Worker !== "function") return openCustomerFile(file);
	const worker = new Worker(
		new URL("./customerFileWorker.ts", import.meta.url),
		{ type: "module" },
	);
	let timeout = 0;
	const sheet = new Promise<CustomerSheet>((resolve, reject) => {
		const giveUp = () => reject(new Refusal(UNREADABLE_FILE));
		timeout = window.setTimeout(giveUp, TIMEOUT_MS);
		worker.addEventListener("error", giveUp);
		worker.addEventListener("messageerror", giveUp);
		worker.addEventListener("message", ({ data }: MessageEvent<FileAnswer>) => {
			if ("sheet" in data) resolve(data.sheet);
			else reject(new Refusal(data.refusal));
		});
		worker.postMessage(file);
	});
	return sheet.finally(() => {
		window.clearTimeout(timeout);
		worker.terminate();
	});
}

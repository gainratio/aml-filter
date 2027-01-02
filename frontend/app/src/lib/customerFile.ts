/** Reads the customer file that a person chose, in a Worker so that the page stays usable. */
import {
	readSpreadsheet,
	type SheetText,
	type SpreadsheetKind,
} from "./spreadsheetText";

const CUSTOMER_IMPORT_MAX_BYTES = 10 * 1024 * 1024;

function supportedKind(fileName: string, bytes: ArrayBuffer): SpreadsheetKind {
	const extension = fileName.toLowerCase().split(".").pop() ?? "";
	if (["xlsm", "xlsb", "xlam"].includes(extension))
		throw new Error("Macro-enabled workbooks are not supported");
	if (extension !== "csv" && extension !== "xls" && extension !== "xlsx")
		throw new Error("Use a .csv, .xls, or .xlsx file");
	const signature = new Uint8Array(bytes.slice(0, 8));
	const isZip = signature[0] === 0x50 && signature[1] === 0x4b;
	const isOle =
		signature[0] === 0xd0 &&
		signature[1] === 0xcf &&
		signature[2] === 0x11 &&
		signature[3] === 0xe0;
	if (extension === "xlsx" && !isZip)
		throw new Error("The XLSX file signature is invalid");
	if (extension === "xls" && !isOle)
		throw new Error("The XLS file signature is invalid");
	return extension;
}

export async function readCustomerImportBuffer(
	buffer: ArrayBuffer,
	fileName = "customers.xlsx",
): Promise<SheetText> {
	if (buffer.byteLength > CUSTOMER_IMPORT_MAX_BYTES)
		throw new Error("File is larger than the 10 MB safety limit");
	return readSpreadsheet(buffer, supportedKind(fileName, buffer));
}

export async function readCustomerImportFile(
	file: Blob & { readonly name?: string },
): Promise<SheetText> {
	if (file.size > CUSTOMER_IMPORT_MAX_BYTES)
		throw new Error("File is larger than the 10 MB safety limit");
	const fileName = file.name ?? "customers.xlsx";
	const buffer = await file.arrayBuffer();
	if (typeof Worker !== "function")
		return readCustomerImportBuffer(buffer, fileName);
	const worker = new Worker(
		new URL("./customerFileWorker.ts", import.meta.url),
		{ type: "module" },
	);
	return new Promise((resolve, reject) => {
		let settled = false;
		const finish = (callback: () => void) => {
			if (settled) return;
			settled = true;
			window.clearTimeout(timeout);
			worker.terminate();
			callback();
		};
		const timeout = window.setTimeout(() => {
			finish(() =>
				reject(
					new Error("Spreadsheet parsing timed out; the file was not imported"),
				),
			);
		}, 30_000);
		worker.addEventListener(
			"message",
			(event: MessageEvent<SheetText | { error: string }>) => {
				finish(() => {
					if ("error" in event.data) reject(new Error(event.data.error));
					else resolve(event.data);
				});
			},
			{ once: true },
		);
		worker.addEventListener(
			"error",
			() =>
				finish(() =>
					reject(
						new Error("Spreadsheet parser failed; the file was not imported"),
					),
				),
			{ once: true },
		);
		worker.addEventListener(
			"messageerror",
			() =>
				finish(() =>
					reject(new Error("Spreadsheet parser returned an invalid result")),
				),
			{ once: true },
		);
		worker.postMessage({ buffer, fileName }, [buffer]);
	});
}

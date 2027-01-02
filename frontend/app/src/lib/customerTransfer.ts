import type { CustomerResponse, IdDocument } from "./api";
import {
	type DateOrder,
	dateOrderOf,
	firstUnclearDate,
	readDate,
	type UnclearDate,
	withFullYear,
} from "./calendarDate";
import {
	hasLostLetter,
	namesThatShowTheLetters,
	rereadName,
} from "./misreadName";
import {
	readSpreadsheet,
	type SheetRow,
	type SheetText,
	type SpreadsheetKind,
} from "./spreadsheetText";

const CUSTOMER_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
const MAX_CELL_CHARS = 4_000;
const MAX_REFERENCE_CHARS = 120;
const MAX_NAME_CHARS = 240;
const MAX_DOCUMENTS = 20;
/** As much of a cell as a message quotes: enough to find it again in the file. */
const MAX_QUOTED_CHARS = 60;

export interface CustomerImportRow {
	readonly rowNumber: number;
	readonly customer_reference: string;
	readonly name: string;
	readonly onboarded_by: string;
	readonly country: string;
	readonly dob: string;
	readonly id_documents: ReadonlyArray<IdDocument>;
}

/** A row that stays out of the import, and why, in words for the person. */
export interface CustomerImportError {
	readonly rowNumber: number;
	readonly name: string;
	readonly message: string;
}

/** What an import would do, for a person to see before anything is saved. */
export interface CustomerImportPreview {
	readonly accepted: ReadonlyArray<CustomerImportRow>;
	/** Rows with the reference and the name of a customer who is already there. */
	readonly duplicates: number;
	readonly leftOut: ReadonlyArray<CustomerImportError>;
	/** The first date in the file that can mean two different days. */
	readonly unclearDate: UnclearDate | null;
	/** The order that other dates in the file prove; without it a person says. */
	readonly provenOrder: DateOrder | null;
	/** A few names to confirm when the letters had to be guessed, or else none. */
	readonly guessedNames: ReadonlyArray<string>;
}

export interface CustomerSpreadsheetRow {
	readonly customer_reference: string;
	readonly name: string;
	readonly onboarded_by: string;
	readonly country: string;
	readonly dob: string;
	readonly id_documents: string;
	readonly onboarding_status: string;
	readonly kyc_risk_rating: string;
	readonly created_at: string;
	readonly updated_at: string;
}

type Field = Exclude<keyof CustomerImportRow, "rowNumber">;
type Fields = Readonly<Record<Field, string>>;

const HEADER_ALIASES: Readonly<Record<string, Field>> = {
	customerreference: "customer_reference",
	reference: "customer_reference",
	customerref: "customer_reference",
	name: "name",
	customername: "name",
	fullname: "name",
	onboardedby: "onboarded_by",
	owner: "onboarded_by",
	country: "country",
	countrycode: "country",
	dob: "dob",
	dateofbirth: "dob",
	birthdate: "dob",
	iddocuments: "id_documents",
	documents: "id_documents",
};

/** What Excel writes when a cell was too narrow for the number: 1.23457E+11. */
const SHORTENED_NUMBER = /^\d(?:\.\d+)?E\+\d+$/;

function canonicalHeader(header: string): string {
	return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function fieldsOf(cells: SheetRow["cells"]): Fields {
	const fields: Record<Field, string> = {
		customer_reference: "",
		name: "",
		onboarded_by: "",
		country: "",
		dob: "",
		id_documents: "",
	};
	for (const [title, value] of Object.entries(cells)) {
		const field = HEADER_ALIASES[canonicalHeader(title)];
		if (field !== undefined) fields[field] = withoutSafetyMark(value).trim();
	}
	return { ...fields, dob: withFullYear(fields.dob) };
}

function text(value: unknown): string {
	return value === null || value === undefined ? "" : String(value).trim();
}

function parseDocuments(
	raw: string,
	dateOrder: DateOrder | null,
): ReadonlyArray<IdDocument> | null {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return null;
		if (parsed.length > MAX_DOCUMENTS) return null;
		return parsed.map((item) => {
			if (!item || typeof item !== "object")
				throw new Error("invalid document");
			const record = item as Record<string, unknown>;
			const docType = text(record.doc_type);
			const number = text(record.number);
			const country = text(record.issuing_country).toUpperCase();
			const expiryValue = text(record.expiry);
			if (
				!docType ||
				!number ||
				docType.length > 80 ||
				number.length > 160 ||
				(country && !/^[A-Z]{2}$/.test(country))
			)
				throw new Error("invalid document");
			const expiry = expiryValue ? readDate(expiryValue, dateOrder) : null;
			if (expiryValue && !expiry) throw new Error("invalid document");
			return { doc_type: docType, number, issuing_country: country, expiry };
		});
	} catch {
		return null;
	}
}

function excerpt(value: string): string {
	return value.length > MAX_QUOTED_CHARS
		? `${value.slice(0, MAX_QUOTED_CHARS)}…`
		: value;
}

/** Something to look for in a row, and the sentence for when it is there. */
type Check = readonly [wrong: boolean, sentence: string];

function referenceChecks(reference: string): ReadonlyArray<Check> {
	return [
		[reference === "", "The reference is missing."],
		[
			reference.length > MAX_REFERENCE_CHARS,
			`The reference is longer than ${MAX_REFERENCE_CHARS} characters.`,
		],
		[
			SHORTENED_NUMBER.test(reference),
			`The spreadsheet shortened this reference to ${reference}, so its digits are lost. Format the column as text, enter the reference again and save the file.`,
		],
	];
}

function nameChecks(name: string): ReadonlyArray<Check> {
	const original = rereadName(name);
	return [
		[name === "", "The name is missing."],
		[
			name.length > MAX_NAME_CHARS,
			`The name is longer than ${MAX_NAME_CHARS} characters.`,
		],
		[
			original !== null,
			`The letters in this name were mixed up before the file got here. It should read ${original}. Correct the name in the file, or add this customer by hand.`,
		],
		[
			original === null && hasLostLetter(name),
			"This name has a question mark or an unreadable sign where a letter should be. Correct the name in the file, or add this customer by hand.",
		],
	];
}

/** What is wrong with the fields of a row, one sentence each. */
function problemsIn(fields: Fields, dateOrder: DateOrder | null): string[] {
	const { customer_reference, name, country, dob } = fields;
	const checks: ReadonlyArray<Check> = [
		[
			Object.values(fields).some((value) => value.length > MAX_CELL_CHARS),
			`One cell in this row is longer than ${MAX_CELL_CHARS.toLocaleString("en-US")} characters.`,
		],
		...referenceChecks(customer_reference),
		...nameChecks(name),
		[
			country !== "" && !/^[A-Z]{2}$/i.test(country),
			`“${excerpt(country)}” is not a two-letter country code such as US.`,
		],
		[
			dob !== "" && readDate(dob, dateOrder) === null,
			`“${excerpt(dob)}” is not a date we can read. Write it like 1980-03-04.`,
		],
	];
	return checks.flatMap(([wrong, sentence]) => (wrong ? [sentence] : []));
}

function readRow(
	rowNumber: number,
	fields: Fields,
	dateOrder: DateOrder | null,
): CustomerImportRow | CustomerImportError {
	const { customer_reference, name, country, dob, onboarded_by } = fields;
	const problems = problemsIn(fields, dateOrder);
	const id_documents = parseDocuments(fields.id_documents, dateOrder);
	if (id_documents === null || problems.length > 0) {
		if (id_documents === null)
			problems.push("We can't read the documents in this row.");
		return { rowNumber, name: excerpt(name), message: problems.join(" ") };
	}
	return {
		rowNumber,
		customer_reference,
		name,
		onboarded_by: onboarded_by || "local",
		country: country.toUpperCase(),
		dob: readDate(dob, dateOrder) ?? "",
		id_documents,
	};
}

function referenceKey(reference: string): string {
	return reference.trim().toUpperCase();
}

/** The same name, whatever its capitals. */
function isSameName(one: string, other: string): boolean {
	return one.localeCompare(other, undefined, { sensitivity: "accent" }) === 0;
}

type Holder = Pick<CustomerResponse, "customer_reference" | "name">;

/**
 * Which rows come in. A reference belongs to one customer only, so a row that
 * gives it to somebody else is left out by name and never dropped in silence.
 */
function sortedOut(
	rows: ReadonlyArray<CustomerImportRow | CustomerImportError>,
	customers: ReadonlyArray<Holder>,
): Pick<CustomerImportPreview, "accepted" | "duplicates" | "leftOut"> {
	const holders = new Map(
		customers.map((c) => [referenceKey(c.customer_reference), c.name]),
	);
	const accepted: CustomerImportRow[] = [];
	const leftOut: CustomerImportError[] = [];
	for (const row of rows) {
		if ("message" in row) {
			leftOut.push(row);
			continue;
		}
		const { rowNumber, name, customer_reference: reference } = row;
		const holder = holders.get(referenceKey(reference));
		if (holder === undefined) {
			holders.set(referenceKey(reference), name);
			accepted.push(row);
		} else if (!isSameName(holder, name)) {
			const message = `The reference ${reference} already belongs to ${holder}.`;
			leftOut.push({ rowNumber, name, message });
		}
	}
	const duplicates = rows.length - accepted.length - leftOut.length;
	return { accepted, duplicates, leftOut };
}

/**
 * What an import of this file would do. When its dates can be read two ways and
 * nothing in it says which, no row comes in until a person has chosen an order.
 */
export function buildCustomerImportPreview(
	sheet: SheetText,
	customers: ReadonlyArray<Holder>,
	chosenOrder: DateOrder | null = null,
): CustomerImportPreview {
	const found = sheet.rows.map(({ rowNumber, cells }) => ({
		rowNumber,
		fields: fieldsOf(cells),
	}));
	const dates = found.map(({ fields }) => fields.dob);
	const unclearDate = firstUnclearDate(dates);
	const provenOrder = dateOrderOf(dates);
	const dateOrder = provenOrder ?? chosenOrder;
	const readable = unclearDate === null || dateOrder !== null ? found : [];
	const rows = readable.map(({ rowNumber, fields }) =>
		readRow(rowNumber, fields, dateOrder),
	);
	const texts = found.flatMap(({ fields }) => Object.values(fields));
	const guessedNames = sheet.lettersGuessed
		? namesThatShowTheLetters(texts).map(excerpt)
		: [];
	return {
		...sortedOut(rows, customers),
		unclearDate,
		provenOrder,
		guessedNames,
	};
}

/** Undoes `spreadsheetSafe`, so that an exported file can be imported again. */
function withoutSafetyMark(value: string): string {
	return value.replace(/^'(?=[=+\-@\t\r])/, "");
}

function spreadsheetSafe(value: string): string {
	return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function customersToSpreadsheetRows(
	customers: ReadonlyArray<CustomerResponse>,
): ReadonlyArray<CustomerSpreadsheetRow> {
	return customers.map((customer) => ({
		customer_reference: spreadsheetSafe(customer.customer_reference),
		name: spreadsheetSafe(customer.name),
		onboarded_by: spreadsheetSafe(customer.onboarded_by),
		country: spreadsheetSafe(customer.country ?? ""),
		dob: customer.dob ?? "",
		id_documents: spreadsheetSafe(JSON.stringify(customer.id_documents)),
		onboarding_status: spreadsheetSafe(customer.onboarding_status),
		kyc_risk_rating: spreadsheetSafe(customer.kyc_risk_rating ?? ""),
		created_at: customer.created_at,
		updated_at: customer.updated_at,
	}));
}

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
		new URL("./customerTransferWorker.ts", import.meta.url),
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

export async function createCustomerExportFile(
	customers: ReadonlyArray<CustomerResponse>,
): Promise<Blob> {
	const xlsx = await import("xlsx");
	const rows = customersToSpreadsheetRows(customers);
	const sheet = xlsx.utils.json_to_sheet([...rows]);
	const workbook = xlsx.utils.book_new();
	xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
	const bytes = xlsx.write(workbook, {
		bookType: "xlsx",
		type: "array",
		compression: true,
	});
	return new Blob([bytes], {
		type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	});
}

/**
 * One row of a customer file: the customer in it, or in plain words why the row
 * stays out. Whatever is doubtful stays out, because half a name or a damaged
 * letter would be checked against the lists and found nowhere.
 */
import type { IdDocument } from "./api";
import {
	type DateOrder,
	dateInWords,
	readDate,
	twoMeaningsOf,
	withFullYear,
} from "./calendarDate";
import type { CustomerColumns, CustomerField } from "./customerColumns";
import { withoutSafetyMark } from "./customerTransfer";
import { hasLostLetter, rereadName } from "./misreadName";
import type { SheetRow } from "./spreadsheetText";

/** As much as anybody types; more than that is a file gone wrong. */
const MAX_CELL_CHARS = 4_000;
const MAX_REFERENCE_CHARS = 120;
const MAX_NAME_CHARS = 240;
const MAX_DOCUMENTS = 20;
const MAX_DOCUMENT_TYPE_CHARS = 80;
const MAX_DOCUMENT_NUMBER_CHARS = 160;
/** As much of a cell as a message quotes: enough to find it again in the file. */
const MAX_QUOTED_CHARS = 60;

const COUNTRY_CODE = /^[A-Z]{2}$/i;
/** What Excel writes when a cell was too narrow for the number: 1.23457E+11. */
const SHORTENED_NUMBER = /^\d(?:[.,]\d+)?E\+\d+$/;
/** What a spreadsheet shows in place of a value: #VALUE!, #N/A, #¡REF!, #NV or ####. */
const SPREADSHEET_ERROR = /^#(?:#+|\S+[!?]|\p{Lu}+\/\p{Lu}+|NV)$/u;

/** A line break and then a separator: the next row of the file went into this cell. */
const NEXT_ROW = /[\r\n].*[,;\t|]/;

/** What a row says about a customer. */
export type CustomerFields = Readonly<Record<CustomerField, string>>;

/** A customer as the file has them, ready to be saved. */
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
export interface LeftOutRow {
	readonly rowNumber: number;
	readonly name: string;
	readonly message: string;
}

/** A sentence about something that is wrong, or false when it is fine. */
type Finding = string | false;

const sentencesIn = (findings: ReadonlyArray<Finding>) =>
	findings.filter((finding) => finding !== false);

export function excerpt(text: string): string {
	const whole = text.trim();
	return whole.length > MAX_QUOTED_CHARS
		? `${whole.slice(0, MAX_QUOTED_CHARS)}…`
		: whole;
}

export function fieldsOf(
	{ cells }: SheetRow,
	{ at }: CustomerColumns,
): CustomerFields {
	const written = (field: CustomerField) =>
		withoutSafetyMark(cells[at[field]] ?? "");
	return {
		customer_reference: written("customer_reference").trim(),
		// Not trimmed: a misread "MILOŠ" ends in a no-break space.
		name: written("name"),
		onboarded_by: written("onboarded_by").trim(),
		country: written("country").trim(),
		dob: withFullYear(written("dob").trim()),
		id_documents: written("id_documents").trim(),
	};
}

/** True when a row goes on after the last title, as it does after a comma inside a name. */
function goesPastTheTitles(
	cells: ReadonlyArray<string>,
	titles: ReadonlyArray<string>,
): boolean {
	const isAfterTheLast = (column: number) =>
		titles.slice(column).every((title) => title === "");
	return (
		cells.length > titles.length ||
		cells.some((text, column) => text !== "" && isAfterTheLast(column))
	);
}

/** True for `"Red Dragon Ltd`, which lacks its second quotation mark. */
function hasOpenQuote(text: string): boolean {
	return text.startsWith('"') && text.split('"').length % 2 === 0;
}

/** What is wrong with the row as a whole. After that, its cells may not hold what their titles say. */
function doubtAbout(
	{ cells }: SheetRow,
	fields: CustomerFields,
	titles: ReadonlyArray<string>,
): string | undefined {
	const values = Object.values(fields);
	const error = values.find((text) => SPREADSHEET_ERROR.test(text));
	const [first] = sentencesIn([
		cells.some(hasOpenQuote) &&
			"A quotation mark in this row is opened but never closed. Delete it, or add the missing one.",
		goesPastTheTitles(cells, titles) &&
			"This row has more cells than there are column titles, so a name may be cut in two. Put quotation marks around a name with a comma in it, or give every column a title.",
		error !== undefined &&
			`The file shows the error ${error} in this row. Correct the cell and save the file again.`,
		values.some((text) => text.length > MAX_CELL_CHARS) &&
			`One cell in this row is longer than ${MAX_CELL_CHARS.toLocaleString("en-US")} characters.`,
	]);
	return first;
}

function referenceFindings(reference: string): ReadonlyArray<Finding> {
	return [
		reference === "" && "The reference is missing.",
		reference.length > MAX_REFERENCE_CHARS &&
			`The reference is longer than ${MAX_REFERENCE_CHARS} characters.`,
		SHORTENED_NUMBER.test(reference) &&
			`The spreadsheet shortened this reference to ${reference}, so its digits are lost. Format the column as text, enter the reference again and save the file.`,
	];
}

function nameFindings(written: string): ReadonlyArray<Finding> {
	const name = written.trim();
	const original = rereadName(written);
	const hasHole = hasLostLetter(original);
	return [
		name === "" && "The name is missing.",
		name.length > MAX_NAME_CHARS &&
			`The name is longer than ${MAX_NAME_CHARS} characters.`,
		NEXT_ROW.test(name) &&
			"This name goes on in the next line. Write one customer in each row, and the whole name in one line.",
		hasHole &&
			"This name has a question mark or an unreadable sign where a letter should be. Correct the name in the file, or add this customer by hand.",
		!hasHole &&
			original !== written &&
			`The letters in this name were mixed up before the file got here. It should read ${original}. Correct the name in the file, or add this customer by hand.`,
	];
}

/** Without an `order`, other dates in the file prove both ways of writing. */
function birthDateFindings(
	dob: string,
	order: DateOrder | null,
): ReadonlyArray<Finding> {
	const unclear = order === null ? twoMeaningsOf(dob) : null;
	return [
		unclear !== null &&
			`“${dob}” can be ${dateInWords(unclear.dayFirst)} or ${dateInWords(unclear.monthFirst)}, and other dates in this file are written both ways. Write the year first, like 1980-12-31.`,
		unclear === null &&
			dob !== "" &&
			readDate(dob, order) === null &&
			`“${excerpt(dob)}” is not a date we can read. Write the year first, like 1980-12-31.`,
	];
}

function textOf(value: unknown): string {
	return value === null || value === undefined ? "" : String(value).trim();
}

function documentIn(item: unknown, order: DateOrder | null): IdDocument | null {
	const fields: Readonly<Record<string, unknown>> = Object(item);
	const doc_type = textOf(fields.doc_type);
	const number = textOf(fields.number);
	const issuing_country = textOf(fields.issuing_country).toUpperCase();
	const expiry = textOf(fields.expiry);
	const lastDay = readDate(expiry, order);
	const isComplete =
		doc_type !== "" &&
		doc_type.length <= MAX_DOCUMENT_TYPE_CHARS &&
		number !== "" &&
		number.length <= MAX_DOCUMENT_NUMBER_CHARS &&
		(issuing_country === "" || COUNTRY_CODE.test(issuing_country)) &&
		(expiry === "" || lastDay !== null);
	return isComplete
		? { doc_type, number, issuing_country, expiry: lastDay }
		: null;
}

/** The identity documents as our own export writes them, or null when one is not whole. */
function documentsIn(
	json: string,
	order: DateOrder | null,
): ReadonlyArray<IdDocument> | null {
	if (json === "") return [];
	try {
		const items: unknown = JSON.parse(json);
		if (!Array.isArray(items) || items.length > MAX_DOCUMENTS) return null;
		const documents = items.flatMap((item) => documentIn(item, order) ?? []);
		return documents.length === items.length ? documents : null;
	} catch {
		return null;
	}
}

/** The customer in a row, or why the row stays out. */
export function readCustomerRow(
	row: SheetRow,
	fields: CustomerFields,
	titles: ReadonlyArray<string>,
	order: DateOrder | null,
): CustomerImportRow | LeftOutRow {
	const { rowNumber } = row;
	const { customer_reference, name, onboarded_by, country, dob } = fields;
	const leftOut = (message: string) => ({
		rowNumber,
		name: excerpt(name),
		message,
	});
	const doubt = doubtAbout(row, fields, titles);
	if (doubt !== undefined) return leftOut(doubt);
	const id_documents = documentsIn(fields.id_documents, order);
	const problems = sentencesIn([
		...referenceFindings(customer_reference),
		...nameFindings(name),
		country !== "" &&
			!COUNTRY_CODE.test(country) &&
			`“${excerpt(country)}” is not a two-letter country code such as US.`,
		...birthDateFindings(dob, order),
		id_documents === null && "We can't read the documents in this row.",
	]);
	if (id_documents === null || problems.length > 0)
		return leftOut(problems.join(" "));
	return {
		rowNumber,
		customer_reference,
		name: name.trim(),
		onboarded_by: onboarded_by || "local",
		country: country.toUpperCase(),
		dob: readDate(dob, order) ?? "",
		id_documents,
	};
}

/**
 * What an import of a customer file would do, for a person to see before
 * anything is saved: which rows come in, which stay out, and what the file
 * itself leaves open.
 */
import type { CustomerResponse } from "./api";
import {
	type DateOrder,
	dateInWords,
	orderProvenBy,
	twoMeaningsOf,
	type UnclearDate,
} from "./calendarDate";
import type { CustomerSheet } from "./customerFile";
import {
	type CustomerFields,
	type CustomerImportRow,
	excerpt,
	fieldsOf,
	type LeftOutRow,
	readCustomerRow,
} from "./customerRow";
import { hasLostLetter, namesThatShowTheLetters } from "./misreadName";
import type { SheetRow } from "./spreadsheetText";

/** What happens to the rows when the person says yes. */
export interface ImportPlan {
	readonly accepted: ReadonlyArray<CustomerImportRow>;
	/** How many rows have a customer who is already there. */
	readonly duplicates: number;
	readonly leftOut: ReadonlyArray<LeftOutRow>;
}

/** A date that shows the order of its column, such as "31/12/1971" in row 5. */
export interface DateProof {
	readonly order: DateOrder;
	readonly text: string;
	readonly rowNumber: number;
}

/** How the birth dates of the file are read when one of them can mean two days. */
export interface DateReading {
	readonly unclear: UnclearDate;
	readonly proof: DateProof | null;
	/** What the person chose, or else what the proof says. */
	readonly order: DateOrder | null;
}

export interface CustomerImportPreview {
	/** Null as long as nobody has said how to read the dates. */
	readonly plan: ImportPlan | null;
	readonly dates: DateReading | null;
	/** Names that may have a wrong letter in them, for the person to confirm. */
	readonly namesToConfirm: ReadonlyArray<string>;
}

interface FilledRow {
	readonly row: SheetRow;
	readonly fields: CustomerFields;
}

type KnownCustomer = Pick<
	CustomerResponse,
	"customer_reference" | "name" | "dob"
>;

/** Somebody who has a reference already; `rowNumber` when they stand in the same file. */
interface Holder {
	readonly name: string;
	readonly dob: string | null;
	readonly rowNumber?: number;
}

/** When other dates prove both orders, there is nothing to choose: an unclear date stays out. */
function readingOf(
	rows: ReadonlyArray<FilledRow>,
	chosen: DateOrder | null,
): { dates: DateReading | null; order: DateOrder | null } {
	const proofs = rows.flatMap(({ row: { rowNumber }, fields: { dob } }) => {
		const order = orderProvenBy(dob);
		return order === null ? [] : [{ order, text: dob, rowNumber }];
	});
	const [proof = null] = proofs;
	if (proofs.some(({ order }) => order !== proof?.order))
		return { dates: null, order: null };
	const order = chosen ?? proof?.order ?? null;
	const unclear = rows
		.map(({ fields }) => twoMeaningsOf(fields.dob))
		.find((date) => date !== null);
	return { dates: unclear ? { unclear, proof, order } : null, order };
}

function namesInDoubt(
	rows: ReadonlyArray<FilledRow>,
	lettersGuessed: boolean,
): ReadonlyArray<string> {
	const names = rows.map(({ fields }) => fields.name);
	// "Guess? Inc." is a real firm, and "Jos?" has lost a letter.
	const asked = names.filter((n) => n.includes("?") && !hasLostLetter(n));
	const texts = rows.flatMap(({ fields }) => Object.values(fields));
	const guessed = lettersGuessed ? namesThatShowTheLetters(texts) : [];
	return [...new Set([...asked, ...guessed].map(excerpt))];
}

function referenceKey(reference: string): string {
	return reference.trim().toUpperCase();
}

/** The same name, whatever its capitals. */
function isSameName(one: string, other: string): boolean {
	return one.localeCompare(other, undefined, { sensitivity: "accent" }) === 0;
}

/** Why a row can't have a reference that somebody holds, or null when it is that customer again. */
function conflictWith(holder: Holder, row: CustomerImportRow): string | null {
	if (!isSameName(holder.name, row.name))
		return `The reference ${row.customer_reference} already belongs to ${holder.name}.`;
	if (row.dob === "" || row.dob === holder.dob) return null;
	const date = holder.dob
		? `with the birth date ${dateInWords(holder.dob)}`
		: "without a birth date";
	return holder.rowNumber === undefined
		? `Already here ${date}. Nothing was changed.`
		: `Row ${holder.rowNumber} has the same reference and name ${date}.`;
}

/**
 * Which rows come in. A reference belongs to one customer only, so a row that
 * gives it to somebody else is left out by name and never dropped in silence.
 */
function planFor(
	rows: ReadonlyArray<CustomerImportRow | LeftOutRow>,
	customers: ReadonlyArray<KnownCustomer>,
): ImportPlan {
	const holders = new Map<string, Holder>(
		customers.map(({ customer_reference, name, dob }) => [
			referenceKey(customer_reference),
			{ name, dob },
		]),
	);
	const accepted: CustomerImportRow[] = [];
	const leftOut: LeftOutRow[] = [];
	for (const row of rows) {
		if ("message" in row) {
			leftOut.push(row);
			continue;
		}
		const { rowNumber, name, customer_reference } = row;
		const holder = holders.get(referenceKey(customer_reference));
		if (holder === undefined) {
			holders.set(referenceKey(customer_reference), row);
			accepted.push(row);
			continue;
		}
		const message = conflictWith(holder, row);
		if (message !== null) leftOut.push({ rowNumber, name, message });
	}
	const duplicates = rows.length - accepted.length - leftOut.length;
	return { accepted, duplicates, leftOut };
}

/** `chosen` is the person's answer when a date in the file can mean two days. */
export function buildCustomerImportPreview(
	{ titles, rows, columns, lettersGuessed }: CustomerSheet,
	customers: ReadonlyArray<KnownCustomer>,
	chosen: DateOrder | null = null,
): CustomerImportPreview {
	const filled = rows.map((row) => ({ row, fields: fieldsOf(row, columns) }));
	const { dates, order } = readingOf(filled, chosen);
	const isOpen = dates !== null && order === null;
	const plan = isOpen
		? null
		: planFor(
				filled.map(({ row, fields }) =>
					readCustomerRow(row, fields, titles, order),
				),
				customers,
			);
	return { plan, dates, namesToConfirm: namesInDoubt(filled, lettersGuessed) };
}

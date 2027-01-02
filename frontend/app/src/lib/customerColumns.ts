/**
 * Which column of a customer file holds what, by the title that somebody gave
 * it. Two columns can fit one field, such as "Reference" and "Customer ID". Then
 * the surer title counts, and the page says that the other column is not used.
 */
import type { CustomerSpreadsheetRow } from "./customerTransfer";
import { Refusal, type SheetText } from "./spreadsheetText";

export type CustomerField =
	| "customer_reference"
	| "name"
	| "onboarded_by"
	| "country"
	| "dob"
	| "id_documents";

export interface CustomerColumns {
	/** Where each field stands, counted from 0, or -1 when the file has no such column. */
	readonly at: Readonly<Record<CustomerField, number>>;
	/** The titles of columns that hold something and are not read. */
	readonly unused: ReadonlyArray<string>;
	/** True for a file that this app exported; its records are not in `unused`. */
	readonly isOurExport: boolean;
}

const ofCustomers = (...words: string[]) =>
	["customer", "client", "account"].flatMap((who) =>
		words.map((word) => who + word),
	);

/** The titles of each field as `plainTitle` writes them, the surest first. */
const TITLES: Readonly<Record<CustomerField, ReadonlyArray<string>>> = {
	customer_reference: [
		"reference",
		"ref",
		"referencenumber",
		"referenceno",
		...ofCustomers("reference", "ref", "number", "no", "nr", "id", "code"),
	],
	name: ["name", "fullname", ...ofCustomers("name")],
	onboarded_by: ["onboardedby", "owner"],
	country: ["country", "countrycode"],
	dob: ["dateofbirth", "dob", "birthdate"],
	id_documents: ["iddocuments", "documents"],
};

/**
 * What our own export records about a customer besides who they are. An import
 * leaves it behind: it is the word of an earlier check, and this one starts anew.
 */
const RECORDS: Readonly<
	Record<Exclude<keyof CustomerSpreadsheetRow, CustomerField>, true>
> = {
	onboarding_status: true,
	kyc_risk_rating: true,
	screening_result: true,
	screening_note: true,
	screened_at: true,
	lists_searched: true,
	lists_not_searched: true,
	created_at: true,
	updated_at: true,
	exported_at: true,
};
/** The record that no other program has under this title. */
const OUR_MARK: keyof typeof RECORDS = "kyc_risk_rating";

/** "Date of birth (DD/MM/YYYY)" as "dateofbirth", and "Customer #" as "customerno". */
function plainTitle(title: string): string {
	return title
		.toLowerCase()
		.replace(/\(.*?\)|\[.*?\]/g, "")
		.replace("#", "no")
		.replace(/[^a-z0-9]/g, "");
}

export function columnsOf({ titles, rows }: SheetText): CustomerColumns {
	const plainTitles = titles.map(plainTitle);
	const columnOf = (field: CustomerField) => {
		const surest = TITLES[field].find((title) => plainTitles.includes(title));
		return surest === undefined ? -1 : plainTitles.indexOf(surest);
	};
	const at = {
		customer_reference: columnOf("customer_reference"),
		name: columnOf("name"),
		onboarded_by: columnOf("onboarded_by"),
		country: columnOf("country"),
		dob: columnOf("dob"),
		id_documents: columnOf("id_documents"),
	};
	if (at.customer_reference < 0 || at.name < 0)
		throw new Refusal(
			"We can't find the customer numbers or names. In the first row of your file, call those columns “Reference” and “Name”.",
		);
	const isOurExport = titles.includes(OUR_MARK);
	const used = new Set<number>(Object.values(at));
	const shownTitle = (title: string, column: number) => {
		if (title === "") return "a column without a title";
		return titles.indexOf(title) < column ? `a second “${title}”` : title;
	};
	const unused = titles.flatMap((title, column) =>
		!used.has(column) &&
		!(isOurExport && title in RECORDS) &&
		rows.some(({ cells }) => cells[column])
			? [shownTitle(title, column)]
			: [],
	);
	return { at, unused, isOurExport };
}

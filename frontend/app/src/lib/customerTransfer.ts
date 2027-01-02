/** The customer table as a spreadsheet file, which the import reads back. */
import type { CatalogListInfo } from "@amlfilter/browser";
import type { TFunction } from "i18next";
import type { WorkSheet } from "xlsx";
import type { CheckedLists, CustomerResponse } from "./api";
import type { ScreeningView } from "./customerScreening";
import { checkedLists, screeningWords } from "./screeningWords";

export interface CustomerSpreadsheetRow extends CheckedLists {
	readonly customer_reference: string;
	readonly name: string;
	readonly onboarded_by: string;
	readonly country: string;
	readonly dob: string;
	readonly id_documents: string;
	readonly onboarding_status: string;
	readonly kyc_risk_rating: string;
	/** The words the page shows for the last check, and what they leave out. */
	readonly screening_result: string;
	readonly screening_note: string;
	readonly created_at: string;
	readonly updated_at: string;
	/** The day the ages and results in this file refer to. */
	readonly exported_at: string;
}

/** Undoes `spreadsheetSafe`, so that an exported file can be imported again. */
export function withoutSafetyMark(value: string): string {
	return value.replace(/^'(?=[=+\-@\t\r])/, "");
}

function spreadsheetSafe(value: string): string {
	return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export interface ScreeningFacts {
	/** What the page shows for a customer's last check. */
	readonly screeningOf: (customer: CustomerResponse) => ScreeningView;
	/** Every list the website offers; null when that could not be read. */
	readonly catalog: ReadonlyArray<CatalogListInfo> | null;
}

/**
 * One row per customer. An auditor may see only this file, so each row carries
 * the result of the last check and which lists it did and did not go through.
 */
export function customersToSpreadsheetRows(
	customers: ReadonlyArray<CustomerResponse>,
	{ screeningOf, catalog }: ScreeningFacts,
	t: TFunction,
	now: Date = new Date(),
): ReadonlyArray<CustomerSpreadsheetRow> {
	return customers.map((customer) => {
		const { badge, details } = screeningWords(screeningOf(customer), t, now);
		return {
			customer_reference: spreadsheetSafe(customer.customer_reference),
			name: spreadsheetSafe(customer.name),
			onboarded_by: spreadsheetSafe(customer.onboarded_by),
			country: spreadsheetSafe(customer.country ?? ""),
			dob: customer.dob ?? "",
			id_documents: spreadsheetSafe(JSON.stringify(customer.id_documents)),
			onboarding_status: spreadsheetSafe(customer.onboarding_status),
			kyc_risk_rating: spreadsheetSafe(customer.kyc_risk_rating ?? ""),
			screening_result: badge,
			screening_note: details.join(" "),
			...checkedLists(customer, catalog, t),
			created_at: customer.created_at,
			updated_at: customer.updated_at,
			exported_at: now.toISOString(),
		};
	});
}

/** An Excel file with this one sheet. */
export function workbookFile(
	xlsx: typeof import("xlsx"),
	sheet: WorkSheet,
	sheetName: string,
): Blob {
	const workbook = xlsx.utils.book_new(sheet, sheetName);
	const bytes = xlsx.write(workbook, {
		bookType: "xlsx",
		type: "array",
		compression: true,
	});
	return new Blob([bytes], {
		type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	});
}

export async function createCustomerExportFile(
	...content: Parameters<typeof customersToSpreadsheetRows>
): Promise<Blob> {
	const xlsx = await import("xlsx");
	const rows = customersToSpreadsheetRows(...content);
	return workbookFile(xlsx, xlsx.utils.json_to_sheet([...rows]), "Customers");
}

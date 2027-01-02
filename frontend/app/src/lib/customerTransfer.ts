/** The customer table as a spreadsheet file, which the import reads back. */
import type { CustomerResponse } from "./api";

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

/** Undoes `spreadsheetSafe`, so that an exported file can be imported again. */
export function withoutSafetyMark(value: string): string {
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

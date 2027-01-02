import { describe, expect, it } from "vitest";
import { importedCustomer as customer } from "../test/customers";
import { readCustomerImportFile } from "./customerFile";
import { buildCustomerImportPreview } from "./customerImport";
import {
	createCustomerExportFile,
	customersToSpreadsheetRows,
} from "./customerTransfer";

describe("customer transfer", () => {
	it("exports a stable, re-importable row shape and escapes formula cells", () => {
		expect(
			customersToSpreadsheetRows([
				customer({
					customer_reference: "+REF-001",
					name: '=HYPERLINK("https://evil")',
					onboarded_by: "-owner",
					country: null,
					kyc_risk_rating: null,
				}),
			]),
		).toEqual([
			{
				customer_reference: "'+REF-001",
				name: '\'=HYPERLINK("https://evil")',
				onboarded_by: "'-owner",
				country: "",
				dob: "1815-12-10",
				id_documents: "[]",
				onboarding_status: "ACTIVE",
				kyc_risk_rating: "",
				created_at: "2026-07-19T10:00:00Z",
				updated_at: "2026-07-19T10:00:00Z",
			},
		]);
	});

	it("round-trips an XLSX export through the same bounded importer", async () => {
		const exported = {
			customer_reference: "-00123",
			name: "+Žofie Křížkovská",
			country: "GB",
			dob: "1815-12-10",
		};
		const blob = await createCustomerExportFile([customer(exported)]);
		const file = Object.assign(blob, { name: "customers.xlsx" });
		const { accepted, leftOut } = buildCustomerImportPreview(
			await readCustomerImportFile(file),
			[],
		);

		expect(leftOut).toEqual([]);
		expect(accepted).toEqual([expect.objectContaining(exported)]);
	});
});

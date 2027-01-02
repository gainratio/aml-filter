import type { CatalogListInfo } from "@amlfilter/browser";
import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";
import { importedCustomer as customer } from "../test/customers";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import type { ReviewMatch } from "./api";
import { openCustomerFile } from "./customerFile";
import { buildCustomerImportPreview } from "./customerImport";
import { screeningStateFor, screeningSummaries } from "./customerScreening";
import {
	createCustomerExportFile,
	customersToSpreadsheetRows,
	type ScreeningFacts,
} from "./customerTransfer";

const TODAY = "2027-01-01";
const NOW = new Date("2027-01-01T18:00:00Z");
const t = i18n.getFixedT("en", "customers");

/** What the page says about each customer while `version` of the lists is loaded. */
function screeningWith(
	catalog: ReadonlyArray<CatalogListInfo>,
	version = stampOf(catalog),
	matches: ReadonlyArray<ReviewMatch> = [],
): ScreeningFacts {
	return {
		catalog,
		screeningOf: (customer) =>
			screeningStateFor(
				screeningSummaries(matches),
				customer,
				{ version, catalog, failed: false, checking: false },
				NOW,
			),
	};
}

describe("customer transfer", () => {
	it("exports a stable, re-importable row shape and escapes formula cells", () => {
		expect(
			customersToSpreadsheetRows(
				[
					customer({
						customer_reference: "+REF-001",
						name: '=HYPERLINK("https://evil")',
						onboarded_by: "-owner",
						country: null,
						kyc_risk_rating: null,
					}),
				],
				screeningWith(publishedLists(TODAY)),
				t,
				NOW,
			),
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
				screening_result: "Check again",
				screening_note: "Not checked yet the way we compare names now.",
				screened_at: "",
				lists_searched: "not known",
				lists_not_searched: "not known",
				created_at: "2026-07-19T10:00:00Z",
				updated_at: "2026-07-19T10:00:00Z",
				exported_at: "2027-01-01T18:00:00.000Z",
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
		const file = await createCustomerExportFile(
			[customer(exported)],
			screeningWith(publishedLists(TODAY)),
			t,
			NOW,
		);
		const sheet = await openCustomerFile(new File([file], "customers.xlsx"));
		const { plan } = buildCustomerImportPreview(sheet, []);

		expect(sheet.columns).toMatchObject({ unused: [], isOurExport: true });
		expect(plan?.leftOut).toEqual([]);
		expect(plan?.accepted).toEqual([expect.objectContaining(exported)]);
	});

	// Someone hands this file to an auditor, so each row must say which lists were
	// searched, which were not, and how old they were. Read back from the file.
	describe("the exported file says what each check covered", () => {
		async function exportedRow(
			searched: ReadonlyArray<CatalogListInfo>,
			published: ReadonlyArray<CatalogListInfo>,
			matches: ReadonlyArray<ReviewMatch> = [],
		) {
			const blob = await createCustomerExportFile(
				[
					customer({
						screened_at: "2027-01-01T10:00:00.000Z",
						screened_list_version: stampOf(searched),
					}),
				],
				screeningWith(published, stampOf(searched), matches),
				t,
				NOW,
			);
			const xlsx = await import("xlsx");
			const book = xlsx.read(await blob.arrayBuffer(), { type: "array" });
			const sheet = book.Sheets.Customers;
			if (sheet === undefined) throw new Error("no Customers sheet");
			const [row] = xlsx.utils.sheet_to_json<Record<string, string>>(sheet);
			if (row === undefined) throw new Error("no row");
			return row;
		}

		it("a check of the US list only", async () => {
			const row = await exportedRow(
				[publishedList("OFAC_SDN", TODAY)],
				publishedLists(TODAY),
			);
			expect(row).toMatchObject({
				screening_result: "US list only",
				screening_note:
					"No match on the US list. The UN, EU and UK lists were not searched.",
				screened_at: "2027-01-01T10:00:00.000Z",
				lists_searched: "US (1 January 2027)",
				lists_not_searched: "UN, EU and UK",
			});
			expect(JSON.stringify(row)).not.toContain("No matches");
		});

		it("a check of every list", async () => {
			const lists = publishedLists(TODAY);
			expect(await exportedRow(lists, lists)).toMatchObject({
				screening_result: "No matches",
				lists_searched:
					"US (1 January 2027), UN (1 January 2027), EU (1 January 2027), UK (1 January 2027)",
				lists_not_searched: "none",
			});
		});

		it("a check of old lists", async () => {
			const old = publishedLists("2026-06-19");
			const row = await exportedRow(old, old);
			expect(row.screening_result).toBe("Old lists");
			expect(row.screening_note).toContain("from 19 June 2026");
			expect(row.lists_searched).toContain("UK (19 June 2026)");
		});

		it("matches that still need review", async () => {
			const row = await exportedRow(
				[publishedList("OFAC_SDN", TODAY)],
				publishedLists(TODAY),
				[
					{
						customer_id: "cust-1",
						resolution_status: "PENDING",
						source_list: "OFAC_SDN",
					} as ReviewMatch,
				],
			);
			expect(row).toMatchObject({
				screening_result: "1 to review",
				screening_note: "The UN, EU and UK lists were not searched.",
			});
		});
	});
});

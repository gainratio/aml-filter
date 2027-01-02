import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomerResponse } from "./api";
import type { DateOrder } from "./calendarDate";
import {
	buildCustomerImportPreview,
	createCustomerExportFile,
	customersToSpreadsheetRows,
	readCustomerImportBuffer,
	readCustomerImportFile,
} from "./customerTransfer";

class FakeTransferWorker {
	static last: FakeTransferWorker | null = null;
	readonly listeners = new Map<string, (event: MessageEvent) => void>();
	readonly terminate = vi.fn();

	constructor() {
		FakeTransferWorker.last = this;
	}

	addEventListener(
		type: string,
		listener: (event: MessageEvent) => void,
	): void {
		this.listeners.set(type, listener);
	}

	postMessage(): void {}

	emit(type: string, data?: unknown): void {
		this.listeners.get(type)?.({ data } as MessageEvent);
	}
}

function customer(overrides: Partial<CustomerResponse> = {}): CustomerResponse {
	return {
		customer_id: "cust-1",
		tenant_id: "local",
		customer_reference: "REF-001",
		name: "Ada Lovelace",
		onboarded_by: "alice",
		country: "GB",
		dob: "1815-12-10",
		onboarding_status: "ACTIVE",
		kyc_risk_rating: "LOW",
		id_documents: [],
		screening_entity_id: null,
		screened_at: null,
		screened_list_version: null,
		created_at: "2026-07-19T10:00:00Z",
		updated_at: "2026-07-19T10:00:00Z",
		...overrides,
	};
}

/** What an import of a workbook with these rows would do. */
async function importOf(
	rows: ReadonlyArray<Record<string, string>>,
	customers: ReadonlyArray<CustomerResponse> = [],
) {
	const xlsx = await import("xlsx");
	const workbook = xlsx.utils.book_new();
	const sheet = xlsx.utils.json_to_sheet([...rows]);
	xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
	const bytes = xlsx.write(workbook, { bookType: "xlsx", type: "array" });
	return buildCustomerImportPreview(
		await readCustomerImportBuffer(bytes, "customers.xlsx"),
		customers,
	);
}

/** What an import of this CSV would do; `encoding` is how it was saved. */
async function importOfCsv(
	lines: ReadonlyArray<string>,
	dateOrder: DateOrder | null = null,
	encoding: "utf8" | "latin1" = "utf8",
) {
	const bytes = Uint8Array.from(Buffer.from(lines.join("\n"), encoding));
	const sheet = await readCustomerImportBuffer(bytes.buffer, "customers.csv");
	return buildCustomerImportPreview(sheet, [], dateOrder);
}

describe("customer transfer", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		FakeTransferWorker.last = null;
	});
	it("understands the usual column titles and tidies the values", async () => {
		const result = await importOf([
			{
				"Customer Reference": " ref-001 ",
				"Full Name": "Ada Lovelace",
				"Onboarded By": "alice",
				"Country Code": "gb",
				"Date of Birth": "12/13/1815",
			},
			{ "Customer Reference": "ref-002", "Full Name": "Alias Person" },
		]);

		expect(result).toEqual({
			accepted: [
				{
					rowNumber: 2,
					customer_reference: "ref-001",
					name: "Ada Lovelace",
					onboarded_by: "alice",
					country: "GB",
					dob: "1815-12-13",
					id_documents: [],
				},
				{
					rowNumber: 3,
					customer_reference: "ref-002",
					name: "Alias Person",
					onboarded_by: "local",
					country: "",
					dob: "",
					id_documents: [],
				},
			],
			duplicates: 0,
			leftOut: [],
			unclearDate: null,
			provenOrder: "monthFirst",
			guessedNames: [],
		});
	});

	it("says what is wrong with a row and still reads the others", async () => {
		const result = await importOf([
			{ customer_reference: "OK-1", name: "Valid Customer" },
			{ "Not A Customer Field": "value" },
			{},
			{
				customer_reference: "BAD-1",
				name: "Tamsin Wexleyplume",
				country: "USA",
				dob: "1980-02-31",
				id_documents: "{bad",
			},
			{ customer_reference: "R".repeat(121), name: "N".repeat(241) },
			{ customer_reference: "LONG", name: "Long", country: "x".repeat(4_001) },
		]);

		expect(result.accepted.map((row) => row.customer_reference)).toEqual([
			"OK-1",
		]);
		expect(result.leftOut).toEqual([
			{
				rowNumber: 3,
				name: "",
				message: "The reference is missing. The name is missing.",
			},
			{
				rowNumber: 5,
				name: "Tamsin Wexleyplume",
				message:
					"“USA” is not a two-letter country code such as US. “1980-02-31” is not a date we can read. Write it like 1980-03-04. We can't read the documents in this row.",
			},
			{
				rowNumber: 6,
				name: `${"N".repeat(60)}…`,
				message:
					"The reference is longer than 120 characters. The name is longer than 240 characters.",
			},
			{
				rowNumber: 7,
				name: "Long",
				message: `One cell in this row is longer than 4,000 characters. “${"x".repeat(60)}…” is not a two-letter country code such as US.`,
			},
		]);
	});

	it("reads the identity documents of a customer", async () => {
		const documents = (items: unknown) => ({
			customer_reference: "DOC-1",
			name: "Documented",
			id_documents: JSON.stringify(items),
		});
		const passport = { doc_type: "PASSPORT", number: "P-1" };
		const { accepted, leftOut } = await importOf([
			documents([
				{ ...passport, issuing_country: "us", expiry: "12/31/2030" },
				passport,
			]),
			documents([{ ...passport, number: "" }]),
			documents([{ ...passport, issuing_country: "USA" }]),
			documents([{ ...passport, expiry: "not-a-date" }]),
			documents(["PASSPORT"]),
			documents(passport),
			documents(Array.from({ length: 21 }, () => passport)),
		]);

		expect(accepted.map((row) => row.id_documents)).toEqual([
			[
				{ ...passport, issuing_country: "US", expiry: "2030-12-31" },
				{ ...passport, issuing_country: "", expiry: null },
			],
		]);
		expect(leftOut).toHaveLength(6);
		expect(new Set(leftOut.map((row) => row.message))).toEqual(
			new Set(["We can't read the documents in this row."]),
		);
	});

	describe("letters", () => {
		it("that had to be guessed are shown in a few names, to be confirmed", async () => {
			const { accepted, guessedNames } = await importOfCsv(
				[
					"Reference,Name",
					"R-1,Tamsin Wexleyplume",
					"R-2,José García",
					"R-3,Zoë Müller",
				],
				null,
				"latin1",
			);
			expect(accepted.map((row) => row.name)).toEqual([
				"Tamsin Wexleyplume",
				"José García",
				"Zoë Müller",
			]);
			expect(guessedNames).toEqual(["José García", "Zoë Müller"]);
		});

		it("that are certain, or not in a column we keep, raise no question", async () => {
			const certain = await importOfCsv(["Reference,Name", "R-1,José García"]);
			expect(certain.guessedNames).toEqual([]);
			const elsewhere = await importOfCsv(
				["Reference,Name,Street", "R-1,Tamsin Wexleyplume,Königstraße 5"],
				null,
				"latin1",
			);
			expect(elsewhere.guessedNames).toEqual([]);
		});

		it.each([
			[
				"IvÃ¡n Ã‰lanvoix",
				"The letters in this name were mixed up before the file got here. It should read Iván Élanvoix.",
			],
			[
				"???????? ????",
				"This name has a question mark or an unreadable sign where a letter should be.",
			],
		])(
			"that were damaged before keep %s out, by name",
			async (name, reason) => {
				const { accepted, leftOut } = await importOfCsv([
					"Reference,Name",
					"R-1,Tamsin Wexleyplume",
					`R-2,${name}`,
				]);
				expect(accepted.map((row) => row.name)).toEqual(["Tamsin Wexleyplume"]);
				expect(leftOut).toEqual([
					{ rowNumber: 3, name, message: expect.stringContaining(reason) },
				]);
			},
		);
	});

	it("refuses a reference whose digits the spreadsheet threw away", async () => {
		const { accepted, leftOut } = await importOfCsv([
			"Reference,Name",
			"1.23457E+11,Tamsin Wexleyplume",
			"1e5,Zoë Müller",
		]);
		expect(accepted.map((row) => row.customer_reference)).toEqual(["1e5"]);
		expect(leftOut[0]?.message).toBe(
			"The spreadsheet shortened this reference to 1.23457E+11, so its digits are lost. Format the column as text, enter the reference again and save the file.",
		);
	});

	describe("birth dates", () => {
		const dated = (...dates: string[]) => [
			"Reference,Name,Date of Birth",
			...dates.map((date, n) => `R-${n + 1},Customer ${n + 1},${date}`),
		];

		it("that can mean two different days are asked about, not guessed", async () => {
			const lines = dated("1980-03-04", "04/03/1980", "5/6/90");
			const unclearDate = {
				text: "04/03/1980",
				dayFirst: "1980-03-04",
				monthFirst: "1980-04-03",
			};
			expect(await importOfCsv(lines)).toEqual({
				accepted: [],
				duplicates: 0,
				leftOut: [],
				unclearDate,
				provenOrder: null,
				guessedNames: [],
			});

			const answered = await importOfCsv(lines, "dayFirst");
			expect(answered.accepted.map((row) => row.dob)).toEqual([
				"1980-03-04",
				"1980-03-04",
				"1990-06-05",
			]);
			expect(answered.unclearDate).toEqual(unclearDate);
		});

		it("need no question when another date in the column settles the order", async () => {
			const { accepted, provenOrder } = await importOfCsv(
				dated("04/03/1980", "13/03/1980"),
			);
			expect(provenOrder).toBe("dayFirst");
			expect(accepted.map((row) => row.dob)).toEqual([
				"1980-03-04",
				"1980-03-13",
			]);
		});
	});

	describe("a reference that is already taken", () => {
		const ada = customer({ customer_reference: "REF-1", name: "Ada Lovelace" });

		it("is only counted when it is the same customer again", async () => {
			const { accepted, duplicates, leftOut } = await importOf(
				[
					{ Reference: "NEW-1", Name: "New One" },
					{ Reference: "ref-1", Name: "ADA LOVELACE" },
					{ Reference: "NEW-1", Name: "New One" },
				],
				[ada],
			);
			expect(accepted.map((row) => row.customer_reference)).toEqual(["NEW-1"]);
			expect(duplicates).toBe(2);
			expect(leftOut).toEqual([]);
		});

		it("leaves somebody else out by name, never in silence", async () => {
			const { accepted, duplicates, leftOut } = await importOf(
				[
					{ Reference: "REF-1", Name: "Boris Vymyshlyenny" },
					{ Reference: "00123", Name: "Tamsin Wexleyplume" },
					{ Reference: "123", Name: "Zoë Müller" },
					{ Reference: "123", Name: "Zoe Muller" },
				],
				[ada],
			);
			expect(accepted.map((row) => row.customer_reference)).toEqual([
				"00123",
				"123",
			]);
			expect(duplicates).toBe(0);
			expect(leftOut).toEqual([
				{
					rowNumber: 2,
					name: "Boris Vymyshlyenny",
					message: "The reference REF-1 already belongs to Ada Lovelace.",
				},
				{
					rowNumber: 5,
					name: "Zoe Muller",
					message: "The reference 123 already belongs to Zoë Müller.",
				},
			]);
		});
	});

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

	it("reads legacy XLS bytes and rejects unsupported macro extensions", async () => {
		const xlsx = await import("xlsx");
		const sheet = xlsx.utils.json_to_sheet([
			{ customer_reference: "XLS-1", name: "Legacy" },
		]);
		const workbook = xlsx.utils.book_new();
		xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
		const bytes = xlsx.write(workbook, { bookType: "xls", type: "array" });
		const result = await readCustomerImportBuffer(bytes, "customers.xls");

		expect(result.rows[0]?.cells.customer_reference).toBe("XLS-1");
		await expect(
			readCustomerImportBuffer(bytes, "customers.xlsm"),
		).rejects.toThrow(/Macro-enabled/);
	});

	it("rejects multi-sheet workbooks and CSV files that are not text", async () => {
		const xlsx = await import("xlsx");
		const workbook = xlsx.utils.book_new();
		xlsx.utils.book_append_sheet(workbook, xlsx.utils.json_to_sheet([]), "One");
		xlsx.utils.book_append_sheet(workbook, xlsx.utils.json_to_sheet([]), "Two");
		const bytes = xlsx.write(workbook, { bookType: "xlsx", type: "array" });
		await expect(
			readCustomerImportBuffer(bytes, "customers.xlsx"),
		).rejects.toThrow(/one worksheet/);
		await expect(
			readCustomerImportBuffer(
				new TextEncoder().encode("a\0b").buffer,
				"customers.csv",
			),
		).rejects.toThrow(/can't read the letters in this file/);
	});

	it("fails closed before parsing an oversized input", async () => {
		const bytes = new Uint8Array(10 * 1024 * 1024 + 1);
		await expect(
			readCustomerImportFile(
				Object.assign(new Blob([bytes]), { name: "customers.csv" }),
			),
		).rejects.toThrow(/10 MB safety limit/);
	});

	it("rejects invalid workbook signatures and excessively wide sheets", async () => {
		const invalid = new TextEncoder().encode("not a workbook").buffer;
		await expect(
			readCustomerImportBuffer(invalid, "customers.xlsx"),
		).rejects.toThrow(/XLSX file signature is invalid/);

		const xlsx = await import("xlsx");
		const wideRow: Record<string, string> = {
			customer_reference: "WIDE-1",
			name: "Wide",
		};
		for (let index = 0; index < 63; index += 1) wideRow[`extra_${index}`] = "x";
		const sheet = xlsx.utils.json_to_sheet([wideRow]);
		const workbook = xlsx.utils.book_new();
		xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
		const bytes = xlsx.write(workbook, { bookType: "xlsx", type: "array" });
		await expect(
			readCustomerImportBuffer(bytes, "customers.xlsx"),
		).rejects.toThrow(/64-column safety limit/);
	});

	it("rejects unsupported extensions, oversized buffers, and bad XLS signatures", async () => {
		await expect(
			readCustomerImportBuffer(new ArrayBuffer(0), "customers.txt"),
		).rejects.toThrow(/\.csv, \.xls, or \.xlsx/);
		await expect(
			readCustomerImportBuffer(new ArrayBuffer(8), "customers.xls"),
		).rejects.toThrow(/XLS file signature is invalid/);
		await expect(
			readCustomerImportBuffer(
				new ArrayBuffer(10 * 1024 * 1024 + 1),
				"customers.xlsx",
			),
		).rejects.toThrow(/10 MB safety limit/);
	});

	it("gives up on a file that takes longer than 30 seconds to read", async () => {
		vi.useFakeTimers();
		vi.stubGlobal("Worker", FakeTransferWorker);
		const never = readCustomerImportFile(
			Object.assign(new Blob(["Reference,Name\n"]), { name: "slow.csv" }),
		);
		const refusal = expect(never).rejects.toThrow(
			"Spreadsheet parsing timed out; the file was not imported",
		);
		await vi.advanceTimersByTimeAsync(30_000);
		await refusal;
		expect(FakeTransferWorker.last?.terminate).toHaveBeenCalledOnce();
	});

	it("rejects worker failures and accepts worker results", async () => {
		vi.stubGlobal("Worker", FakeTransferWorker);
		const file = Object.assign(
			new Blob(["customer_reference,name\nWORKER-1,Worker\n"]),
			{ name: "customers.csv" },
		);
		const success = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		const nothing = { rows: [], lettersGuessed: false };
		FakeTransferWorker.last?.emit("message", nothing);
		await expect(success).resolves.toEqual(nothing);

		const parserError = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		FakeTransferWorker.last?.emit("error");
		await expect(parserError).rejects.toThrow(/parser failed/);

		const messageError = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		FakeTransferWorker.last?.emit("messageerror");
		await expect(messageError).rejects.toThrow(/invalid result/);

		const workerPayloadError = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		FakeTransferWorker.last?.emit("message", {
			error: "parser payload rejected",
		});
		await expect(workerPayloadError).rejects.toThrow(/payload rejected/);
	});
});

import { readFileSync } from "node:fs";
import {
	type Browser,
	type BrowserContextOptions,
	expect,
	type Page,
	test,
} from "@playwright/test";
import * as XLSX from "xlsx";
import { CHECK_TIMEOUT_MS, goTo, importToFinish } from "./customers";

/**
 * What a person sees in a customer file is what AML-Filter keeps and checks:
 * names, customer numbers and birth dates. Driven through the real page with the
 * real Worker, database and screening engine, over the committed signed lists.
 *
 * Why a browser: the file is read in a Worker, and a birth date once moved by a
 * day only for people whose computer runs in a time zone east of London.
 */

const PREVIEW = "Review customer import";
const CHOOSE_FILE = "Import CSV/XLS/XLSX";
/** "Ivan Fakovich" is a made-up person on the committed demo OFAC list. */
const LISTED = "Iván Fakovich";
const PHONE = { width: 390, height: 844 };

const ZONES = [
	"Asia/Kolkata",
	"Europe/Berlin",
	"Australia/Sydney",
	"America/Los_Angeles",
];

interface CustomerFile {
	readonly name: string;
	readonly mimeType: string;
	readonly buffer: Buffer;
}

function csv(lines: string[], encoding: BufferEncoding = "utf8"): CustomerFile {
	const buffer = Buffer.from(lines.join("\r\n"), encoding);
	return { name: "customers.csv", mimeType: "text/csv", buffer };
}

/** A workbook whose birth dates are real Excel dates, as a person types them. */
function workbook(rows: ReadonlyArray<ReadonlyArray<unknown>>): CustomerFile {
	const book = XLSX.utils.book_new();
	const sheet = XLSX.utils.aoa_to_sheet(rows.map((row) => [...row]));
	XLSX.utils.book_append_sheet(book, sheet, "Customers");
	return {
		name: "customers.xlsx",
		mimeType: "application/octet-stream",
		buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
	};
}

/** The Customers page in a fresh browser profile, and what its console says. */
async function openCustomers(
	browser: Browser,
	settings: BrowserContextOptions,
): Promise<{ page: Page; errors: string[] }> {
	const context = await browser.newContext(settings);
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	await page.goto("/customers");
	await page.locator("#analyst-name").fill("Import Analyst");
	await page.locator("#analyst-name").press("Enter");
	await expect(page.getByRole("button", { name: CHOOSE_FILE })).toBeVisible();
	return { page, errors };
}

async function choose(page: Page, file: CustomerFile) {
	await page.getByLabel("Customer spreadsheet").setInputFiles(file);
	const preview = page.getByRole("region", { name: PREVIEW });
	await expect(preview.getByText(file.name)).toBeVisible();
	return preview;
}

/** Presses "Import" and waits until everybody in the preview is checked. */
async function importAll(page: Page, customers: number) {
	await page.getByRole("button", { name: /^Import \d+ customer/ }).click();
	return importToFinish(page, customers);
}

/** The row of a stored customer. */
const customerRow = (page: Page, reference: string) =>
	page.getByRole("row").filter({
		has: page.getByRole("button", { name: `Edit ${reference}`, exact: true }),
	});

interface ExportedRow {
	readonly customer_reference: string;
	readonly name: string;
	readonly dob?: string;
}

/** What the database holds, read from the file that "Export XLSX" saves. */
async function exported(page: Page): Promise<string[][]> {
	const download = page.waitForEvent("download");
	await page.getByRole("button", { name: "Export XLSX" }).click();
	const book = XLSX.read(readFileSync(await (await download).path()));
	const sheet = book.Sheets[book.SheetNames[0] ?? ""];
	if (sheet === undefined) throw new Error("the export has no sheet");
	return XLSX.utils
		.sheet_to_json<ExportedRow>(sheet)
		.map((row) => [row.customer_reference, row.name, row.dob ?? ""])
		.sort();
}

test("a listed person is found under an accented name and a number with zeros", async ({
	browser,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 2);
	const { page, errors } = await openCustomers(browser, {});

	// Plain UTF-8, as web shops and bookkeeping programs write it. Number 123
	// belongs to somebody else, so losing the zeros would lose the listed person.
	const preview = await choose(
		page,
		csv([
			"Reference,Name,Country,Date of Birth",
			"123,Žofie Křížkovská,CZ,",
			`00123,${LISTED},RU,1971-03-14`,
		]),
	);
	await expect(
		preview.getByText("2 ready · 0 duplicates skipped · 0 left out"),
	).toBeVisible();
	await expect(preview.getByRole("row").nth(2)).toHaveText(
		`00123${LISTED}RU14 March 1971`,
	);
	await importAll(page, 2);

	await expect(customerRow(page, "00123")).toContainText("1 to review");
	expect(await exported(page)).toEqual([
		["00123", LISTED, "1971-03-14"],
		["123", "Žofie Křížkovská", ""],
	]);
	expect(errors).toEqual([]);
	await page.context().close();
});

test("whoever is left out stays listed, and comes in with the corrected file", async ({
	browser,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 3);
	const { page, errors } = await openCustomers(browser, {});
	const preview = await choose(
		page,
		csv([
			"Customer Number,Name,Phone",
			// Once, the quotation mark that is never closed swallowed the next rows.
			'00001,"Ivan Fakovich,555 0101',
			"00002,Olga Notrealova,555 0102",
			...Array.from({ length: 11 }, (_, n) => `${10 + n},,555 0103`),
		]),
	);
	await expect(
		preview.getByText("1 ready · 0 duplicates skipped · 12 left out"),
	).toBeVisible();
	await expect(preview.getByRole("listitem")).toHaveCount(12);

	await preview.getByRole("button", { name: "Import 1 customer" }).click();
	await expect(page.getByRole("button", { name: CHOOSE_FILE })).toBeDisabled();
	const result = await importToFinish(page, 1);
	await expect(page.getByRole("button", { name: CHOOSE_FILE })).toBeEnabled();
	await expect(customerRow(page, "00002")).toContainText("1 to review");

	await page.getByRole("link", { name: "Review", exact: true }).click();
	await expect(result).toHaveCount(0);
	await page.getByRole("link", { name: "Customers", exact: true }).click();
	await expect(
		result.getByText(
			"These 12 were left out and are not checked. Correct them in your file and import it again.",
		),
	).toBeVisible();
	await expect(result.getByRole("listitem")).toHaveCount(12);

	const download = page.waitForEvent("download");
	await result
		.getByRole("button", { name: "Save these 12 rows as a file" })
		.click();
	const saved = await download;
	expect(saved.suggestedFilename()).toBe("customers-left-out.xlsx");
	const book = XLSX.read(readFileSync(await saved.path()));
	const rows = XLSX.utils.sheet_to_json<string[]>(
		book.Sheets[book.SheetNames[0] ?? ""] ?? {},
		{ header: 1 },
	);
	expect(rows.slice(0, 3)).toEqual([
		["Customer Number", "Name", "Phone", "Why it was left out"],
		[
			"00001",
			'"Ivan Fakovich',
			"555 0101",
			"A quotation mark in this row is opened but never closed. Delete it, or add the missing one.",
		],
		["10", "", "555 0103", "The name is missing."],
	]);

	// What a person does in Excel: the names are put right, nothing else.
	const corrected = rows.map(([number, name, ...others], n) => [
		number,
		["Name", "Ivan Fakovich"][n] ?? (name || `Customer ${n}`),
		...others,
	]);
	const again = await choose(page, workbook(corrected));
	await expect(
		again.getByText("12 ready · 0 duplicates skipped · 0 left out"),
	).toBeVisible();
	await expect((await importAll(page, 12)).getByRole("list")).toHaveCount(0);
	await expect(customerRow(page, "00001")).toContainText("1 to review");
	expect(errors).toEqual([]);
	await page.context().close();
});

test("a row that would lose a name, a number or a date stays out and says why", async ({
	browser,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 2);
	const { page, errors } = await openCustomers(browser, {});
	const preview = await choose(
		page,
		csv([
			"Customer Number,Name,Date of birth",
			"1,Guess? Inc.,",
			"2,NESTLÉ®,",
			"3,Fakovich Trading, SA,",
			"4,Zoë Müller,#VALUE!",
			'"1,23457E+11",Tamsin Wexleyplume,',
			"5,MILOÅ\u00a0,",
			"6,José García,1980-04-03",
			"6,José García,1951-11-30",
			"7,Olga Notrealova,1975",
		]),
	);
	// A firm can end a word like this, and so can a name that lost a letter.
	await expect(preview.getByRole("listitem")).toHaveText(["Guess? Inc."]);
	await preview.getByRole("button", { name: "Yes, they look right" }).click();
	await expect(
		preview.getByText("3 ready · 0 duplicates skipped · 6 left out"),
	).toBeVisible();
	await expect(preview.getByRole("listitem")).toHaveText([
		/^Row 4 · Fakovich Trading: This row has more cells than there are column titles, so a name may be cut in two\./,
		/^Row 5 · Zoë Müller: The file shows the error #VALUE! in this row\./,
		/^Row 6 · Tamsin Wexleyplume: The spreadsheet shortened this reference to 1,23457E\+11,/,
		/^Row 7 · MILOÅ: The letters in this name were mixed up before the file got here\. It should read MILOŠ\./,
		"Row 9 · José García: Row 8 has the same reference and name with the birth date 3 April 1980.",
		"Row 10 · Olga Notrealova: “1975” is not a date we can read. Write the year first, like 1980-12-31.",
	]);
	await importAll(page, 3);

	const again = await choose(
		page,
		csv(["Reference,Name,DOB", "6,José García,1951-11-30"]),
	);
	await expect(again.getByRole("listitem")).toHaveText([
		"Row 2 · José García: Already here with the birth date 3 April 1980. Nothing was changed.",
	]);
	expect(errors).toEqual([]);
	await page.context().close();
});

test("the preview names the columns that are not used", async ({ browser }) => {
	const { page, errors } = await openCustomers(browser, {});
	const preview = await choose(
		page,
		csv(["Reference,Name,Surname,Phone", "R-1,Ivan,Fakovich,555 0101"]),
	);
	await expect(
		preview.getByText(
			"Not used: Surname, Phone. The whole name has to be in the column “Name”.",
		),
	).toBeVisible();
	expect(errors).toEqual([]);
	await page.context().close();
});

test("a file that can't be used is answered in one plain sentence", async ({
	browser,
}) => {
	const { page, errors } = await openCustomers(browser, {});
	// Excel wraps a workbook with a password into a file that starts like this.
	const locked = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
	const twoSheets = XLSX.read(workbook([["Reference", "Name"]]).buffer);
	XLSX.utils.book_append_sheet(twoSheets, XLSX.utils.aoa_to_sheet([["Mug"]]));
	const CANNOT_OPEN =
		"We can't open this file. Save it in Excel as .xlsx, without a password.";
	const files: ReadonlyArray<readonly [string, Buffer, string]> = [
		["locked.xlsx", locked, CANNOT_OPEN],
		["page.xls", Buffer.from("<table><td>1</td></table>"), CANNOT_OPEN],
		[
			"two-sheets.xlsx",
			XLSX.write(twoSheets, { type: "buffer", bookType: "xlsx" }),
			"This file has more than one sheet. Keep only the sheet with your customers.",
		],
		[
			"long.csv",
			csv(["Reference,Name", ...Array.from({ length: 5_001 }, () => "1,Zoë")])
				.buffer,
			"This file has more than 5,000 rows. Split it.",
		],
		[
			"only-titles.csv",
			csv(["Reference,Name"]).buffer,
			"There are no customers in this file.",
		],
		[
			"spanish.csv",
			csv(["Número;Nombre", "00123;Zoë Müller"]).buffer,
			"We can't find the customer numbers or names. In the first row of your file, call those columns “Reference” and “Name”.",
		],
	];
	for (const [name, buffer, sentence] of files) {
		await page
			.getByLabel("Customer spreadsheet")
			.setInputFiles({ name, mimeType: "application/octet-stream", buffer });
		await expect(page.getByText(`Error: ${sentence}`), name).toBeVisible();
		await expect(page.getByRole("region", { name: PREVIEW })).toHaveCount(0);
	}
	expect(errors).toEqual([]);
	await page.context().close();
});

for (const zone of ZONES) {
	test(`a birth date is the same day in ${zone}, from CSV and XLSX`, async ({
		browser,
	}) => {
		test.setTimeout(CHECK_TIMEOUT_MS * 2);
		const { page, errors } = await openCustomers(browser, { timezoneId: zone });

		const fromCsv = await choose(
			page,
			csv(["Reference,Name,DOB", "CSV-1,Tamsin Wexleyplume,1980-07-04"]),
		);
		await expect(fromCsv.getByText("4 July 1980")).toBeVisible();
		await importAll(page, 1);

		const excelDate = { t: "n", v: 29_406, z: "dd.mm.yyyy" };
		const fromXlsx = await choose(
			page,
			workbook([
				["Reference", "Name", "DOB"],
				["XLSX-1", "Quillon Obbledorf", excelDate],
			]),
		);
		await expect(fromXlsx.getByText("4 July 1980")).toBeVisible();
		await importAll(page, 1);

		expect(await exported(page)).toEqual([
			["CSV-1", "Tamsin Wexleyplume", "1980-07-04"],
			["XLSX-1", "Quillon Obbledorf", "1980-07-04"],
		]);
		expect(errors).toEqual([]);
		await page.context().close();
	});
}

test("the plain CSV of a Windows computer asks about its letters and dates", async ({
	browser,
}) => {
	const { page, errors } = await openCustomers(browser, {});

	// A Russian file: its letters come out as nonsense, and a person sees that.
	const russian = Buffer.from([
		...Buffer.from("Reference,Name\r\nR-1,"),
		...[0xc4, 0xec, 0xe8, 0xf2, 0xf0, 0xe8, 0xe9],
	]);
	const wrong = await choose(page, {
		name: "russian.csv",
		mimeType: "text/csv",
		buffer: russian,
	});
	await expect(wrong.getByText("Äìèòðèé")).toBeVisible();
	await wrong.getByRole("button", { name: "No, letters are wrong" }).click();
	await expect(wrong).toHaveCount(0);
	await expect(
		page.getByText(/so nothing was imported\. Save it again as an Excel/),
	).toBeVisible();

	// A Polish one is readable text by accident: Ó and Ł became one Cyrillic letter.
	const polish = await choose(page, {
		name: "polish.csv",
		mimeType: "text/csv",
		buffer: Buffer.from([
			...Buffer.from("Reference,Name\r\nR-1,FAŁSZYWA SP"),
			...[0xd3, 0xa3],
			...Buffer.from("KA"),
		]),
	});
	await expect(polish.getByRole("listitem")).toHaveText(["FAŁSZYWA SPӣKA"]);

	// A Spanish one: the guess is right.
	const right = await choose(
		page,
		csv(
			["Reference,Name,DOB", "R-1,José García,04/03/1980", "R-2,Zoë Müller,"],
			"latin1",
		),
	);
	await expect(right.getByRole("listitem")).toHaveText([
		"José García",
		"Zoë Müller",
	]);
	await right.getByRole("button", { name: "Yes, they look right" }).click();
	await expect(right.getByRole("button", { name: /^Import/ })).toHaveCount(0);
	await right.getByLabel("4 March 1980").check();
	await expect(right.getByRole("row").nth(1)).toHaveText(
		"R-1José García—4 March 1980",
	);
	await expect(
		right.getByRole("button", { name: "Import 2 customers" }),
	).toBeEnabled();
	expect(errors).toEqual([]);
	await page.context().close();
});

test("a date that fits only one order is a proposal, which a person can turn down", async ({
	browser,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 2);
	const { page, errors } = await openCustomers(browser, {});
	// An American file, and one date that somebody typed the European way.
	const preview = await choose(
		page,
		csv([
			"Reference,Name,DOB",
			"R-1,Tamsin Wexleyplume,03/04/1971",
			"R-2,Quillon Obbledorf,05/06/1980",
			"R-3,Zoë Müller,31/12/1971",
		]),
	);
	await expect(
		preview.getByLabel("3 April 1971, because of 31/12/1971 in row 4"),
	).toBeChecked();
	await expect(preview.getByRole("row").nth(1)).toContainText("3 April 1971");

	await preview.getByLabel("4 March 1971").check();
	await expect(preview.getByRole("row").nth(1)).toContainText("4 March 1971");
	await importAll(page, 3);
	expect(await exported(page)).toEqual([
		["R-1", "Tamsin Wexleyplume", "1971-03-04"],
		["R-2", "Quillon Obbledorf", "1980-05-06"],
		["R-3", "Zoë Müller", "1971-12-31"],
	]);

	const both = await choose(
		page,
		csv([
			"Reference,Name,DOB",
			"B-1,Tamsin Wexleyplume,12/31/1971",
			"B-2,Quillon Obbledorf,31/12/1971",
			"B-3,Zoë Müller,03/04/1971",
		]),
	);
	await expect(both.getByRole("radio")).toHaveCount(0);
	await expect(both.getByRole("listitem")).toHaveText([
		/^Row 4 · Zoë Müller: “03\/04\/1971” can be 3 April 1971 or 4 March 1971,/,
	]);
	expect(errors).toEqual([]);
	await page.context().close();
});

test("after a wrong answer an import is undone, all but whoever was decided about", async ({
	browser,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 3);
	const { page, errors } = await openCustomers(browser, {});
	page.on("dialog", (dialog) => dialog.accept());
	const file = csv([
		"Reference,Name,DOB",
		`R-1,${LISTED},04/03/1980`,
		"R-2,Olga Notrealova,05/06/1975",
	]);
	await (await choose(page, file)).getByLabel("3 April 1980").check();
	const result = await importAll(page, 2);

	// A decision comes first, and then somebody sees the wrong dates.
	await goTo(page, "Review");
	const match = page.locator("tbody tr", { hasText: "R-1" });
	await match.getByRole("combobox").selectOption("TRUE_POSITIVE");
	await match.locator("button.btn-primary").click();
	await expect(match).toContainText("Confirmed match");
	await goTo(page, "Customers");
	await result.getByRole("button", { name: "Undo this import" }).click();

	const undone = page.getByRole("region", { name: "Import undone" });
	await expect(undone.getByRole("status")).toHaveText(
		"1 customer was taken out. You can import the file again.",
	);
	await expect(undone.getByRole("listitem")).toHaveText([`R-1 · ${LISTED}`]);
	await expect(customerRow(page, "R-1")).toContainText("Confirmed match");
	await expect(customerRow(page, "R-2")).toHaveCount(0);

	// The same file with the right answer.
	const again = await choose(page, file);
	await again.getByLabel("4 March 1980").check();
	await expect(again.getByRole("listitem")).toHaveText([
		`Row 2 · ${LISTED}: Already here with the birth date 3 April 1980. Nothing was changed.`,
	]);
	await importAll(page, 1);
	await expect(customerRow(page, "R-2")).toContainText("1 to review");
	expect(await exported(page)).toEqual([
		["R-1", LISTED, "1980-04-03"],
		["R-2", "Olga Notrealova", "1975-06-05"],
	]);
	expect(errors).toEqual([]);
	await page.context().close();
});

test("on a phone the preview fits the screen, whatever the file holds", async ({
	browser,
}) => {
	const { page, errors } = await openCustomers(browser, { viewport: PHONE });
	const preview = await choose(
		page,
		csv([
			"Reference,Name",
			`R-1,${"Wexleyplume".repeat(20)}`,
			...Array.from({ length: 60 }, (_, n) => `L-${n},`),
		]),
	);

	// Squeezed into the table, this sentence once stood one letter to a line.
	const sentence = await preview
		.getByText("Check that the names, numbers and dates are right.")
		.boundingBox();
	expect(sentence?.width).toBeGreaterThan(PHONE.width / 2);
	// All 60 rows that stay out are there, in a box of their own.
	const leftOut = preview.getByRole("list", { name: "Left out" });
	await expect(leftOut.getByRole("listitem")).toHaveCount(60);
	expect((await leftOut.boundingBox())?.height).toBeLessThan(PHONE.height / 2);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(PHONE.width);
	expect(errors).toEqual([]);
	await page.context().close();
});

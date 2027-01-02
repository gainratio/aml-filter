import { readFileSync } from "node:fs";
import {
	type Browser,
	type BrowserContextOptions,
	expect,
	type Page,
	test,
} from "@playwright/test";
import * as XLSX from "xlsx";

/**
 * What a person sees in a customer file is what AML-Filter keeps and checks:
 * names, customer numbers and birth dates. Driven through the real page with the
 * real Worker, database and screening engine, over the committed signed lists.
 *
 * Why a browser: the file is read in a Worker, and a birth date once moved by a
 * day only for people whose computer runs in a time zone east of London.
 */

const PREVIEW = "Review customer import";
/** "Ivan Fakovich" is a made-up person on the committed demo OFAC list. */
const LISTED = "Iván Fakovich";
const CHECK_TIMEOUT_MS = 120_000;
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
	await page.getByRole("button", { name: /start reviewing/i }).click();
	await expect(
		page.getByRole("heading", { name: "KYC Customer Onboarding" }),
	).toBeVisible();
	return { page, errors };
}

async function choose(page: Page, file: CustomerFile) {
	await page.getByLabel("Customer spreadsheet").setInputFiles(file);
	const preview = page.getByRole("region", { name: PREVIEW });
	await expect(preview.getByText(file.name)).toBeVisible();
	return preview;
}

async function importAll(page: Page, customers: number): Promise<void> {
	await page.getByRole("button", { name: /^Import \d+ customer/ }).click();
	await expect(
		page
			.getByRole("status")
			.filter({ hasText: `Imported ${customers} customer` }),
	).toBeVisible({ timeout: CHECK_TIMEOUT_MS });
}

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

	const listed = page
		.getByRole("row")
		.filter({ has: page.getByRole("button", { name: "Edit 00123" }) });
	await expect(listed).toContainText("1 to review");
	expect(await exported(page)).toEqual([
		["00123", LISTED, "1971-03-14"],
		["123", "Žofie Křížkovská", ""],
	]);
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

test("one date that fits only one order settles how the others are read", async ({
	browser,
}) => {
	const { page, errors } = await openCustomers(browser, {});
	const european = await choose(
		page,
		csv([
			"Reference,Name,DOB",
			"R-1,Tamsin Wexleyplume,03/04/1971",
			"R-2,Quillon Obbledorf,31/12/1971",
		]),
	);
	await expect(
		european.getByText(
			"In this file the day comes first, so 03/04/1971 is 3 April 1971.",
		),
	).toBeVisible();
	await expect(european.getByRole("row").nth(1)).toContainText("3 April 1971");

	const american = await choose(
		page,
		csv([
			"Reference,Name,DOB",
			"R-1,Tamsin Wexleyplume,03/04/1971",
			"R-2,Quillon Obbledorf,12/31/1971",
		]),
	);
	await expect(
		american.getByText(
			"In this file the month comes first, so 03/04/1971 is 4 March 1971.",
		),
	).toBeVisible();
	await expect(american.getByRole("row").nth(1)).toContainText("4 March 1971");
	expect(errors).toEqual([]);
	await page.context().close();
});

test("on a phone the preview fits the screen, whatever the file holds", async ({
	browser,
}) => {
	const { page, errors } = await openCustomers(browser, { viewport: PHONE });
	const preview = await choose(
		page,
		csv(["Reference,Name", `R-1,${"Wexleyplume".repeat(20)}`, "R-2,"]),
	);

	// Squeezed into the table, this sentence once stood one letter to a line.
	const sentence = await preview
		.getByText("Check that the names, numbers and dates are right.")
		.boundingBox();
	expect(sentence?.width).toBeGreaterThan(PHONE.width / 2);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth),
	).toBeLessThanOrEqual(PHONE.width);
	expect(errors).toEqual([]);
	await page.context().close();
});

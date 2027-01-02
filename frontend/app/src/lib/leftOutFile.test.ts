/** A person corrects the rows that an import left out, in Excel, and imports that file. */
import { describe, expect, it } from "vitest";
import { type CellObject, read, utils, type WorkSheet, write } from "xlsx";
import { openCustomerFile } from "./customerFile";
import { buildCustomerImportPreview } from "./customerImport";
import { createLeftOutFile, leftOutFileName } from "./leftOutFile";

const csv = (...lines: string[]) => new File([lines.join("\n")], "mine.csv");

async function openAndPlan(file: File) {
	const sheet = await openCustomerFile(file);
	const { plan } = buildCustomerImportPreview(sheet, []);
	if (plan === null) throw new Error("the dates in this file are not clear");
	return { sheet, plan };
}

/** The file that the page offers for the rows of `file` that stay out. */
async function leftOutOf(file: File): Promise<File> {
	const { sheet, plan } = await openAndPlan(file);
	return new File([await createLeftOutFile(sheet, plan.leftOut)], "left.xlsx");
}

/** What somebody sees and does with the file in Excel. */
async function inExcel(file: File, change: (sheet: WorkSheet) => void) {
	const book = read(await file.arrayBuffer(), { cellNF: true });
	const sheet = book.Sheets[book.SheetNames[0] ?? ""];
	if (sheet === undefined) throw new Error("the file has no sheet");
	change(sheet);
	return new File([write(book, { type: "array" })], "corrected.xlsx");
}

async function rowsIn(file: File): Promise<string[][]> {
	let rows: string[][] = [];
	await inExcel(file, (sheet) => {
		rows = utils.sheet_to_json<string[]>(sheet, { header: 1 });
	});
	return rows;
}

const MINE = csv(
	"Customer Number;Name;Phone;Date of birth",
	"00123;Tamsin Wexleyplume;555 0101;1980-03-04",
	"00124;;555 0102;",
	"00125;Žofie Křížkovská;555 0103;31.02.1980",
);

describe("the file of the rows that an import left out", () => {
	it("has the person's own columns as they came, and why each row was left out", async () => {
		expect(await rowsIn(await leftOutOf(MINE))).toEqual([
			[
				"Customer Number",
				"Name",
				"Phone",
				"Date of birth",
				"Why it was left out",
			],
			["00124", "", "555 0102", "", "The name is missing."],
			[
				"00125",
				"Žofie Křížkovská",
				"555 0103",
				"31.02.1980",
				"“31.02.1980” is not a date we can read. Write the year first, like 1980-12-31.",
			],
		]);
	});

	it("comes in once it is corrected, and the reasons are not read as a column", async () => {
		const corrected = await inExcel(await leftOutOf(MINE), (sheet) => {
			utils.sheet_add_aoa(sheet, [["Zoë Müller"]], { origin: "B2" });
			utils.sheet_add_aoa(sheet, [["1980-02-29"]], { origin: "D3" });
		});
		const { sheet, plan } = await openAndPlan(corrected);
		expect(plan.leftOut).toEqual([]);
		expect(plan.accepted).toEqual([
			expect.objectContaining({
				customer_reference: "00124",
				name: "Zoë Müller",
			}),
			expect.objectContaining({
				customer_reference: "00125",
				name: "Žofie Křížkovská",
				dob: "1980-02-29",
			}),
		]);
		expect(sheet.columns.unused).toEqual(["Phone"]);
	});

	it("keeps the zeros of a number that somebody types into an empty cell", async () => {
		const file = await leftOutOf(csv("Reference,Name", ",Zoë Müller"));
		await inExcel(file, (sheet) => {
			const reference: CellObject = sheet.A2;
			expect(reference.z).toBe("@");
		});
	});

	it("leaves the same rows out again when nobody corrected them", async () => {
		const first = await openAndPlan(
			csv(
				"Reference,Name",
				"1,García López, José",
				'2,"Red Dragon Ltd',
				"3,#VALUE!",
				"4,Ivan Fakovich",
			),
		);
		expect(first.plan.leftOut).toHaveLength(3);
		const file = new File(
			[await createLeftOutFile(first.sheet, first.plan.leftOut)],
			"left.xlsx",
		);
		const again = await openAndPlan(file);
		expect(again.plan.accepted).toEqual([]);
		expect(again.plan.leftOut.map((row) => row.message)).toEqual(
			first.plan.leftOut.map((row) => row.message),
		);
		// Their file has the reasons once, however often it goes round.
		const [titles] = await rowsIn(await leftOutOf(file));
		expect(titles).toEqual(["Reference", "Name", "", "Why it was left out"]);
	});

	it.each([
		["customers.csv", "customers-left-out.xlsx"],
		["my.list 2026.XLSX", "my.list 2026-left-out.xlsx"],
		["customers-left-out.xlsx", "customers-left-out.xlsx"],
	])("is called after the file it comes from: %s", (own, name) => {
		expect(leftOutFileName(own)).toBe(name);
	});
});

import { describe, expect, it } from "vitest";
import { importedCustomer as customer } from "../test/customers";
import type { CustomerResponse } from "./api";
import type { DateOrder } from "./calendarDate";
import { openCustomerFile } from "./customerFile";
import { buildCustomerImportPreview } from "./customerImport";

interface Situation {
	readonly customers?: ReadonlyArray<CustomerResponse>;
	/** What the person says that 04/03/1980 means. */
	readonly order?: DateOrder;
	/** How the file was saved. */
	readonly encoding?: BufferEncoding;
}

/** What the page shows for a CSV with these lines. */
async function previewOf(
	lines: ReadonlyArray<string>,
	{ customers = [], order, encoding = "utf8" }: Situation = {},
) {
	const bytes = Uint8Array.from(Buffer.from(lines.join("\n"), encoding));
	const sheet = await openCustomerFile(new File([bytes], "customers.csv"));
	return buildCustomerImportPreview(sheet, customers, order);
}

/** What would happen to the rows of a CSV that leaves no question open. */
async function planOf(lines: ReadonlyArray<string>, situation?: Situation) {
	const { plan } = await previewOf(lines, situation);
	if (plan === null) throw new Error("the dates in this file are not clear");
	return plan;
}

const named = (rows: ReadonlyArray<{ readonly name: string }>) =>
	rows.map(({ name }) => name);

describe("the rows of a customer file", () => {
	it("come in as they are written, whatever order the columns have", async () => {
		const plan = await planOf([
			"Date of Birth,Country Code,Full Name,Onboarded By,Customer Reference",
			"12/13/1815,gb, Ada Lovelace ,alice,00123",
			",,Zoë Müller,,ref-002",
		]);
		expect(plan).toEqual({
			accepted: [
				{
					rowNumber: 2,
					customer_reference: "00123",
					name: "Ada Lovelace",
					onboarded_by: "alice",
					country: "GB",
					dob: "1815-12-13",
					id_documents: [],
				},
				{
					rowNumber: 3,
					customer_reference: "ref-002",
					name: "Zoë Müller",
					onboarded_by: "local",
					country: "",
					dob: "",
					id_documents: [],
				},
			],
			duplicates: 0,
			leftOut: [],
		});
	});

	it("stay out with a reason when something is wrong, and the others come in", async () => {
		const plan = await planOf([
			"Reference,Name,Country,DOB,Documents",
			"OK-1,Valid Customer",
			",,us",
			"BAD-1,Tamsin Wexleyplume,USA,1980-02-31,{bad",
			`${"R".repeat(121)},${"N".repeat(241)}`,
			`LONG,Long,${"x".repeat(4_001)}`,
		]);
		expect(named(plan.accepted)).toEqual(["Valid Customer"]);
		expect(plan.leftOut).toEqual([
			{
				rowNumber: 3,
				name: "",
				message: "The reference is missing. The name is missing.",
			},
			{
				rowNumber: 4,
				name: "Tamsin Wexleyplume",
				message:
					"“USA” is not a two-letter country code such as US. “1980-02-31” is not a date we can read. Write the year first, like 1980-12-31. We can't read the documents in this row.",
			},
			{
				rowNumber: 5,
				name: `${"N".repeat(60)}…`,
				message:
					"The reference is longer than 120 characters. The name is longer than 240 characters.",
			},
			{
				rowNumber: 6,
				name: "Long",
				message: "One cell in this row is longer than 4,000 characters.",
			},
		]);
	});

	describe("that may hold only part of a name", () => {
		const SHIFTED =
			"This row has more cells than there are column titles, so a name may be cut in two. Put quotation marks around a name with a comma in it, or give every column a title.";

		it.each([
			[
				"a comma without quotation marks",
				["Reference,Name", "1,García López, José"],
			],
			[
				"a comma that turns the end of a name into a country",
				["Reference,Name,Country", "1,Fakovich Trading, SA,"],
			],
			[
				"something after the last title",
				["Reference,Name,", "1,Ivan,Fakovich"],
			],
		])("stay out: %s", async (_, lines) => {
			const plan = await planOf([...lines, "2,Tamsin Wexleyplume"]);
			expect(named(plan.accepted)).toEqual(["Tamsin Wexleyplume"]);
			expect(plan.leftOut.map((row) => row.message)).toEqual([SHIFTED]);
		});

		it("come in when every row just ends with one comma too many", async () => {
			const plan = await planOf([
				"Reference,Name",
				"1,Ivan Fakovich,",
				"2,Zoë Müller,",
			]);
			expect(named(plan.accepted)).toEqual(["Ivan Fakovich", "Zoë Müller"]);
		});

		it("stay out after a quotation mark that is never closed, and take nobody with them", async () => {
			const OPEN =
				"A quotation mark in this row is opened but never closed. Delete it, or add the missing one.";
			const plan = await planOf([
				"Reference,Name",
				'2,"Red Dragon Ltd',
				'3,"Blue Dragon, Ltd',
				"4,Ivan Fakovich",
				'5,"""Old"" Mill"',
			]);
			expect(named(plan.accepted)).toEqual(["Ivan Fakovich", '"Old" Mill']);
			expect(plan.leftOut).toEqual([
				{ rowNumber: 2, name: '"Red Dragon Ltd', message: OPEN },
				{ rowNumber: 3, name: '"Blue Dragon', message: OPEN },
			]);
		});

		it("stay out when the next line went into the name, and another customer with it", async () => {
			const plan = await planOf([
				"Reference,Name",
				'2,"Red Dragon Ltd',
				'3,Ivan Fakovich"',
				'4,"Iván',
				'Élanvoix"',
			]);
			expect(named(plan.accepted)).toEqual(["Iván\nÉlanvoix"]);
			expect(plan.leftOut.map((row) => row.message)).toEqual([
				"This name goes on in the next line. Write one customer in each row, and the whole name in one line.",
			]);
		});
	});

	it.each([
		["the birth date", "1,Zoë Müller,#VALUE!", "#VALUE!"],
		["the name", "1,#N/A,1980-12-31", "#N/A"],
		["the reference", "#¡REF!,Zoë Müller,", "#¡REF!"],
		["the name, as a German Excel writes it", "1,#NV,", "#NV"],
		["the reference, in a column that was too narrow", "####,Zoë,", "####"],
	])("stay out when %s is an error", async (_, line, shown) => {
		const plan = await planOf(["Reference,Name,DOB", line, "#12,Ivan,"]);
		expect(plan.accepted.map((row) => row.customer_reference)).toEqual(["#12"]);
		expect(plan.leftOut.map((row) => row.message)).toEqual([
			`The file shows the error ${shown} in this row. Correct the cell and save the file again.`,
		]);
	});

	it.each(["1.23457E+11", "1,23457E+11"])(
		"stay out when the spreadsheet threw digits of the reference away: %s",
		async (reference) => {
			const plan = await planOf([
				"Reference;Name",
				`${reference};Tamsin Wexleyplume`,
				"1e5;Zoë Müller",
			]);
			expect(named(plan.accepted)).toEqual(["Zoë Müller"]);
			expect(plan.leftOut[0]?.message).toBe(
				`The spreadsheet shortened this reference to ${reference}, so its digits are lost. Format the column as text, enter the reference again and save the file.`,
			);
		},
	);
});

describe("the identity documents of a customer", () => {
	const PASSPORT = { doc_type: "PASSPORT", number: "P-1" };
	const documents = (items: unknown) =>
		`DOC-1,Documented,"${JSON.stringify(items).replaceAll('"', '""')}"`;
	const TITLES = "Reference,Name,Documents";

	it("come in with the customer", async () => {
		const { accepted } = await planOf([
			TITLES,
			documents([
				{ ...PASSPORT, issuing_country: "us", expiry: "12/31/2030" },
				PASSPORT,
			]),
		]);
		expect(accepted[0]?.id_documents).toEqual([
			{ ...PASSPORT, issuing_country: "US", expiry: "2030-12-31" },
			{ ...PASSPORT, issuing_country: "", expiry: null },
		]);
	});

	it.each([
		["without a number", [{ ...PASSPORT, number: "" }]],
		["of an unknown country", [{ ...PASSPORT, issuing_country: "USA" }]],
		["with an odd expiry date", [{ ...PASSPORT, expiry: "not-a-date" }]],
		["that are only a word", ["PASSPORT"]],
		["that are no list", PASSPORT],
		["that are too many", Array.from({ length: 21 }, () => PASSPORT)],
	])("keep the customer out %s", async (_, items) => {
		const { accepted, leftOut } = await planOf([TITLES, documents(items)]);
		expect(accepted).toEqual([]);
		expect(leftOut.map((row) => row.message)).toEqual([
			"We can't read the documents in this row.",
		]);
	});

	it("expire on the day that the birth dates of the file show the order of", async () => {
		const [line = ""] = [documents([{ ...PASSPORT, expiry: "05/06/2030" }])];
		const expiryNextTo = async (birthDate: string) => {
			const titles = `${TITLES},DOB`;
			const plan = await planOf([titles, `${line},`, `2,Zoë,,${birthDate}`]);
			return plan.accepted[0]?.id_documents[0]?.expiry;
		};
		expect(await expiryNextTo("31/12/1971")).toBe("2030-06-05");
		expect(await expiryNextTo("12/31/1971")).toBe("2030-05-06");
	});
});

describe("letters", () => {
	it("that had to be guessed are shown in a few names, to be confirmed", async () => {
		const { plan, namesToConfirm } = await previewOf(
			[
				"Reference,Name",
				"R-1,Tamsin Wexleyplume",
				"R-2,José García",
				"R-3,Zoë Müller",
			],
			{ encoding: "latin1" },
		);
		expect(namesToConfirm).toEqual(["José García", "Zoë Müller"]);
		expect(plan?.accepted).toHaveLength(3);
	});

	it("that are certain, or not in a column we keep, raise no question", async () => {
		const certain = await previewOf(["Reference,Name", "R-1,José García"]);
		expect(certain.namesToConfirm).toEqual([]);
		const elsewhere = await previewOf(
			["Reference,Name,Street", "R-1,Tamsin Wexleyplume,Königstraße 5"],
			{ encoding: "latin1" },
		);
		expect(elsewhere.namesToConfirm).toEqual([]);
	});

	it("may be lost where a word ends in a question mark, so a person says", async () => {
		const { plan, namesToConfirm } = await previewOf([
			"Reference,Name",
			"R-1,Guess? Inc.",
			"R-2,Zoë Müller",
			"R-3,Iv?n Élanvoix",
		]);
		expect(namesToConfirm).toEqual(["Guess? Inc."]);
		expect(named(plan?.accepted ?? [])).toEqual(["Guess? Inc.", "Zoë Müller"]);
	});

	it.each([
		[
			"IvÃ¡n Ã‰lanvoix",
			"The letters in this name were mixed up before the file got here. It should read Iván Élanvoix.",
		],
		[
			"MILOÅ\u00A0",
			"The letters in this name were mixed up before the file got here. It should read MILOŠ.",
		],
		[
			"ZdenÄ›k KĹ™Ă\u00ADĹľ",
			"The letters in this name were mixed up before the file got here. It should read Zdeněk Kříž.",
		],
		[
			"JosÃ© GarcÃa",
			"This name has a question mark or an unreadable sign where a letter should be.",
		],
		[
			"???????? ????",
			"This name has a question mark or an unreadable sign where a letter should be.",
		],
		[
			"Ivï¿½n Falso",
			"This name has a question mark or an unreadable sign where a letter should be.",
		],
	])("that were damaged before keep %s out, by name", async (name, reason) => {
		const { accepted, leftOut } = await planOf([
			"Reference,Name",
			"R-1,NESTLÉ®",
			`R-2,${name}`,
		]);
		expect(named(accepted)).toEqual(["NESTLÉ®"]);
		expect(leftOut).toEqual([
			{
				rowNumber: 3,
				name: name.trim(),
				message: expect.stringContaining(reason),
			},
		]);
	});
});

describe("birth dates", () => {
	const dated = (...dates: string[]) => [
		"Reference,Name,Date of Birth",
		...dates.map((date, n) => `R-${n + 1},Customer ${n + 1},${date}`),
	];
	const MARCH_OR_APRIL = {
		text: "04/03/1980",
		dayFirst: "1980-03-04",
		monthFirst: "1980-04-03",
	};

	it("that can mean two different days are asked about, not guessed", async () => {
		const lines = dated("1980-03-04", "04/03/1980", "5/6/90");
		const open = await previewOf(lines);
		expect(open.plan).toBeNull();
		expect(open.dates).toEqual({
			unclear: MARCH_OR_APRIL,
			proof: null,
			order: null,
		});

		const answered = await previewOf(lines, { order: "dayFirst" });
		expect(answered.dates?.order).toBe("dayFirst");
		expect(answered.plan?.accepted.map((row) => row.dob)).toEqual([
			"1980-03-04",
			"1980-03-04",
			"1990-06-05",
		]);
	});

	it("follow another date that proves the order, until a person says otherwise", async () => {
		// Three American dates, and one that somebody typed the European way.
		const lines = dated("04/03/1980", "05/06/1980", "07/08/1990", "31/12/1971");
		const proven = await previewOf(lines);
		expect(proven.dates).toEqual({
			unclear: MARCH_OR_APRIL,
			proof: { order: "dayFirst", text: "31/12/1971", rowNumber: 5 },
			order: "dayFirst",
		});
		expect(proven.plan?.accepted[0]?.dob).toBe("1980-03-04");

		const corrected = await previewOf(lines, { order: "monthFirst" });
		expect(corrected.dates?.order).toBe("monthFirst");
		expect(corrected.plan?.accepted.map((row) => row.dob)).toEqual([
			"1980-04-03",
			"1980-05-06",
			"1990-07-08",
			"1971-12-31",
		]);
	});

	it("stay out by name when other dates in the file prove both orders", async () => {
		const { dates, plan } = await previewOf(
			dated("31/12/1971", "12/31/1971", "03/04/1971"),
		);
		expect(dates).toBeNull();
		expect(named(plan?.accepted ?? [])).toEqual(["Customer 1", "Customer 2"]);
		expect(plan?.leftOut).toEqual([
			{
				rowNumber: 4,
				name: "Customer 3",
				message:
					"“03/04/1971” can be 3 April 1971 or 4 March 1971, and other dates in this file are written both ways. Write the year first, like 1980-12-31.",
			},
		]);
	});
});

describe("a reference that is already taken", () => {
	const TITLES = "Reference,Name,DOB";
	const ada = customer({
		customer_reference: "REF-1",
		name: "Ada Lovelace",
		dob: "1980-04-03",
	});
	const someone = customer({
		customer_reference: "REF-2",
		name: "Zoë Müller",
		dob: null,
	});
	const customers = [ada, someone];

	it("is only counted when it is the same customer again", async () => {
		const plan = await planOf(
			[
				TITLES,
				"NEW-1,New One,",
				"ref-1,ADA LOVELACE,1980-04-03",
				"REF-1,Ada Lovelace,",
				"NEW-1,New One,",
			],
			{ customers },
		);
		expect(named(plan.accepted)).toEqual(["New One"]);
		expect(plan.duplicates).toBe(3);
		expect(plan.leftOut).toEqual([]);
	});

	it("leaves somebody else out by name, never in silence", async () => {
		const plan = await planOf(
			[
				TITLES,
				"REF-1,Boris Vymyshlyenny,",
				"00123,Tamsin Wexleyplume,",
				"123,Zoë Müller,",
				"123,Zoe Muller,",
			],
			{ customers },
		);
		expect(named(plan.accepted)).toEqual(["Tamsin Wexleyplume", "Zoë Müller"]);
		expect(plan.duplicates).toBe(0);
		expect(plan.leftOut).toEqual([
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

	it("leaves the same name with another birth date out, and says which one is here", async () => {
		const plan = await planOf(
			[
				TITLES,
				"REF-1,Ada Lovelace,1980-03-04",
				"REF-2,Zoë Müller,1951-11-30",
				"7,José García,1980-03-04",
				"7,José García,1951-11-30",
				"8,Olga Notrealova,",
				"8,Olga Notrealova,1951-11-30",
			],
			{ customers },
		);
		expect(plan.accepted.map((row) => row.rowNumber)).toEqual([4, 6]);
		expect(plan.duplicates).toBe(0);
		expect(plan.leftOut.map((row) => row.message)).toEqual([
			"Already here with the birth date 3 April 1980. Nothing was changed.",
			"Already here without a birth date. Nothing was changed.",
			"Row 4 has the same reference and name with the birth date 4 March 1980.",
			"Row 6 has the same reference and name without a birth date.",
		]);
	});
});

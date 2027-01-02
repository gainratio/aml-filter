/**
 * What a person sees in the spreadsheet is what arrives: letters, customer
 * numbers and days. The made-up names use the letters that customers really have.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { CellObject } from "xlsx";
import { readSpreadsheet, type SpreadsheetKind } from "./spreadsheetText";

const NAMES = [
	"Iván Élanvoix",
	"Žofie Křížkovská",
	"Łucja Brzęczyk",
	"Дмитрий Выдуманный",
	"قاسم الخيالي",
	"王虚构",
];

function csvOf(title: string, values: ReadonlyArray<string>): string {
	const rows = values.map((value, n) => `${value},${n + 1}`);
	return [`${title},No`, ...rows].join("\r\n");
}

function utf8(text: string): ArrayBuffer {
	return Uint8Array.from(new TextEncoder().encode(text)).buffer;
}

/** UTF-16 with its byte-order mark, the way Excel saves "Unicode Text". */
function utf16(text: string, littleEndian: boolean): ArrayBuffer {
	const marked = `\uFEFF${text}`;
	const view = new DataView(new ArrayBuffer(marked.length * 2));
	for (let index = 0; index < marked.length; index += 1)
		view.setUint16(index * 2, marked.charCodeAt(index), littleEndian);
	return view.buffer;
}

/** The bytes a program writes that knows only one old Windows alphabet. */
function legacy(text: string, encoding: string): ArrayBuffer {
	const letters = new TextDecoder(encoding).decode(
		Uint8Array.from({ length: 256 }, (_, byte) => byte),
	);
	return Uint8Array.from(text, (letter) => letters.indexOf(letter)).buffer;
}

/** One worksheet with the column "Value". */
async function workbookOf(
	cells: ReadonlyArray<CellObject>,
	bookType: "xlsx" | "xls" | "biff5",
): Promise<ArrayBuffer> {
	const xlsx = await import("xlsx");
	const sheet = xlsx.utils.aoa_to_sheet([["Value"], ...cells.map((c) => [c])]);
	const workbook = xlsx.utils.book_new();
	xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
	return xlsx.write(workbook, { bookType, type: "array" });
}

async function read(title: string, bytes: ArrayBuffer, kind: SpreadsheetKind) {
	const { titles, rows, lettersGuessed } = await readSpreadsheet(bytes, kind);
	const column = titles.indexOf(title);
	return { texts: rows.map((row) => row.cells[column]), lettersGuessed };
}

const text = (value: string): CellObject => ({ t: "s", v: value });
const number = (value: number, format: string): CellObject => ({
	t: "n",
	v: value,
	z: format,
});

describe("the letters of a CSV file", () => {
	const file = csvOf("Name", NAMES);

	it.each([
		["UTF-8", utf8(file)],
		["UTF-8 with the mark at its start", utf8(`\uFEFF${file}`)],
		["the UTF-16 of Excel", utf16(file.replaceAll(",", "\t"), true)],
		["UTF-16 the other way round", utf16(file, false)],
	])("arrive intact from %s", async (_, bytes) => {
		expect(await read("Name", bytes, "csv")).toEqual({
			texts: NAMES,
			lettersGuessed: false,
		});
	});

	it("are a guess in the plain CSV that Excel on Windows writes", async () => {
		const names = ["José García", "Zoë Müller", "Ole’s Smørrebrød"];
		const western = legacy(csvOf("Name", names), "windows-1252");
		expect(await read("Name", western, "csv")).toEqual({
			texts: names,
			lettersGuessed: true,
		});
	});

	it.each([
		["windows-1251", "Дмитрий Выдуманный", "Äìèòðèé Âûäóìàííûé"],
		["windows-1250", "Łucja Brzęczyk", "£ucja Brzêczyk"],
	])(
		"are a wrong guess in %s, and it says so",
		async (encoding, name, seen) => {
			const bytes = legacy(csvOf("Name", [name]), encoding);
			expect(await read("Name", bytes, "csv")).toEqual({
				texts: [seen],
				lettersGuessed: true,
			});
		},
	);

	it("are a guess when they make a word that no language writes", async () => {
		// "SPÓŁKA" from a Polish computer, which happens to be valid UTF-8 too.
		const polish = legacy(csvOf("Name", ["SPÓŁKA JAWNA"]), "windows-1250");
		expect(await read("Name", polish, "csv")).toEqual({
			texts: ["SPӣKA JAWNA"],
			lettersGuessed: true,
		});
	});

	it("are certain in a file that is marked as UTF-8, whatever it says", async () => {
		const marked = utf8(`\uFEFF${csvOf("Name", ["Cергiй Вигаданий"])}`);
		expect(await read("Name", marked, "csv")).toEqual({
			texts: ["Cергiй Вигаданий"],
			lettersGuessed: false,
		});
	});

	it("keep the no-break space that a misread name can end in", async () => {
		const bytes = utf8(csvOf("Name", [" MILOÅ\u00A0 "]));
		expect((await read("Name", bytes, "csv")).texts).toEqual(["MILOÅ\u00A0"]);
	});

	it.each([
		["has a sign that no alphabet of Windows knows", [0x4e, 0x0a, 0x81]],
		["is not text at all", [0x4e, 0x0a, 0x00, 0x01, 0xff]],
		["has gaps in its UTF-8", [0x4e, 0x0a, 0x00, 0x41]],
	])("are refused when the file %s", async (_, bytes) => {
		await expect(
			readSpreadsheet(Uint8Array.from(bytes).buffer, "csv"),
		).rejects.toThrow(
			"We can't read the letters in this file, so nothing was imported.",
		);
	});
});

describe("the columns of a CSV file", () => {
	const name = "García López, José, Dr.";

	it.each([
		["commas", `Reference,Name\r\n00123,"${name}"`],
		["the semicolons of Spain or Germany", `Reference;Name\r\n00123;${name}`],
		["tabs", `Reference\tName\r\n00123\t${name}`],
		[
			"the sign that its first line names",
			`sep=;\r\nReference;Name\r\n00123;${name}`,
		],
	])("are separated by %s, whatever the names hold", async (_, file) => {
		const { titles, rows } = await readSpreadsheet(utf8(file), "csv");
		expect(titles).toEqual(["Reference", "Name"]);
		expect(rows.map((row) => row.cells)).toEqual([["00123", name]]);
	});

	it("are not found by the signs inside a title", async () => {
		const file = 'Reference;Name;"Notes, calls, mail"\n1;Zoë Müller;none';
		const { titles, rows } = await readSpreadsheet(utf8(file), "csv");
		expect(titles).toEqual(["Reference", "Name", "Notes, calls, mail"]);
		expect(rows.map((row) => row.cells)).toEqual([["1", "Zoë Müller", "none"]]);
	});

	it("stay in their order, whatever the titles are", async () => {
		const file = "Name,2024,,Name\nZoë,1,2,Müller";
		const { titles, rows } = await readSpreadsheet(utf8(file), "csv");
		expect(titles).toEqual(["Name", "2024", "", "Name"]);
		expect(rows.map((row) => row.cells)).toEqual([["Zoë", "1", "2", "Müller"]]);
	});
});

describe("the quotation marks of a CSV file", () => {
	const rowsOf = async (...lines: string[]) => {
		const file = ["Reference,Name", ...lines].join("\r\n");
		const { rows } = await readSpreadsheet(utf8(file), "csv");
		return rows.map((row) => row.cells);
	};

	it("hold commas, line breaks and other quotation marks together", async () => {
		expect(
			await rowsOf('1,"García López, José"', '2,"The ""Old"" Mill\r\nBakery"'),
		).toEqual([
			["1", "García López, José"],
			["2", 'The "Old" Mill\r\nBakery'],
		]);
	});

	it("can have a blank in front of them", async () => {
		expect(await rowsOf('1, "García López, José"')).toEqual([
			["1", "García López, José"],
		]);
	});

	it("take no other row with them when one is never closed", async () => {
		const others = ["3,Ivan Fakovich", "4,Zoë Müller"];
		const read = [
			["2", '"Red Dragon Ltd'],
			["3", "Ivan Fakovich"],
			["4", "Zoë Müller"],
		];
		expect(await rowsOf('2,"Red Dragon Ltd', ...others)).toEqual(read);
		expect(
			await rowsOf('2,"Red Dragon Ltd', ...others, '5,"García, José"'),
		).toEqual([...read, ["5", "García, José"]]);
	});

	it("are ordinary signs inside a name", async () => {
		expect(await rowsOf('1,Ivan "The Hat" Fakovich', '2,"Old" Mill')).toEqual([
			["1", 'Ivan "The Hat" Fakovich'],
			["2", '"Old" Mill'],
		]);
	});
});

describe("the letters of an Excel file", () => {
	it.each(["xlsx", "xls"] as const)(
		"arrive intact from %s",
		async (bookType) => {
			const bytes = await workbookOf(NAMES.map(text), bookType);
			expect(await read("Value", bytes, bookType)).toEqual({
				texts: NAMES,
				lettersGuessed: false,
			});
		},
	);

	it("are a guess in Excel 95, which does not name its alphabet", async () => {
		// As a Russian computer wrote it. SheetJS cannot write these letters, so
		// they are put in place of a name of the same length.
		const name = legacy("Дмитрий Выдуманный", "windows-1251");
		const placeholder = "x".repeat(name.byteLength);
		const bytes = new Uint8Array(
			await workbookOf([text(placeholder)], "biff5"),
		);
		const at = bytes.findIndex((_, start) =>
			bytes.subarray(start, start + 9).every((byte) => byte === 0x78),
		);
		bytes.set(new Uint8Array(name), at);
		expect(await read("Value", bytes.buffer, "xls")).toEqual({
			texts: ["Äìèòðèé Âûäóìàííûé"],
			lettersGuessed: true,
		});
	});
});

describe("customer numbers", () => {
	it("arrive from a CSV exactly as they are written there", async () => {
		const numbers = ["00123", "123", "10-12", "2024-01", "1e5", "(12)", "12%"];
		const bytes = utf8(csvOf("Reference", numbers));
		expect((await read("Reference", bytes, "csv")).texts).toEqual(numbers);
	});

	it('lose the ="…" that some programs put around them to keep the zeros', async () => {
		const bytes = utf8('Reference,Name\n="00123",Tamsin\n');
		expect((await read("Reference", bytes, "csv")).texts).toEqual(["00123"]);
	});

	it.each(["xlsx", "xls"] as const)(
		"arrive from %s as the sheet shows them",
		async (bookType) => {
			const bytes = await workbookOf(
				[
					text("00123"),
					number(123, "00000"),
					number(123, "General"),
					number(12, '"C-"0000'),
					number(123_456_789_012, "General"),
				],
				bookType,
			);
			expect((await read("Value", bytes, bookType)).texts).toEqual([
				"00123",
				"00123",
				"123",
				"C-0012",
				"123456789012",
			]);
		},
	);

	it("show that they are not exact beyond the 15 digits that Excel keeps", async () => {
		const bytes = await workbookOf(
			[number(1_234_567_890_123_456, "0")],
			"xlsx",
		);
		expect((await read("Value", bytes, "xlsx")).texts).toEqual([
			"1.234567890123456E+15",
		]);
	});
});

describe("days", () => {
	const timeZone = process.env.TZ;
	afterEach(() => {
		process.env.TZ = timeZone;
	});

	it.each([
		"Asia/Kolkata",
		"Europe/Berlin",
		"Europe/London",
		"Australia/Sydney",
		"America/Los_Angeles",
	])("of an Excel file are the same in %s", async (zone) => {
		process.env.TZ = zone;
		const bytes = await workbookOf(
			[
				number(29_284, "m/d/yyyy"),
				number(29_406, "dd.mm.yyyy"),
				number(25_573.75, "yyyy-mm-dd hh:mm"),
			],
			"xlsx",
		);
		expect((await read("Value", bytes, "xlsx")).texts).toEqual([
			"1980-03-04",
			"1980-07-04",
			"1970-01-05",
		]);
	});
});

describe("rows", () => {
	it("keep the number they have in the sheet when some rows are blank", async () => {
		const { rows } = await readSpreadsheet(
			utf8("\r\nReference,Name\r\n\r\nR-1,\r\n,,\r\nR-2,\r\n"),
			"csv",
		);
		expect(rows).toEqual([
			{ rowNumber: 4, cells: ["R-1", ""] },
			{ rowNumber: 6, cells: ["R-2", ""] },
		]);
	});

	it("are all read, however many blank rows lie between them", async () => {
		const names = Array.from({ length: 3_000 }, (_, n) => `Name ${n}`);
		const spaced = utf8(["Name", ...names].join("\n\n"));
		expect((await read("Name", spaced, "csv")).texts).toEqual(names);

		const sheet = await workbookOf(
			names.flatMap((name) => [text(name), text("")]),
			"xlsx",
		);
		expect((await read("Value", sheet, "xlsx")).texts).toEqual(names);
	});

	it("are refused together when there are more than 5,000", async () => {
		const names = Array.from({ length: 5_001 }, (_, n) => `Name ${n}`);
		await expect(
			readSpreadsheet(utf8(["Name", ...names].join("\n")), "csv"),
		).rejects.toThrow("This file has more than 5,000 rows. Split it.");
		const allowed = utf8(["Name", ...names.slice(1)].join("\n"));
		expect((await readSpreadsheet(allowed, "csv")).rows).toHaveLength(5_000);
	});

	it.each(["ID", "TABLE"])(
		"are read from a CSV whose first column is called %s",
		async (title) => {
			const bytes = utf8(`${title};Name\n1;Iván Élanvoix\n`);
			expect((await read("Name", bytes, "csv")).texts).toEqual([
				"Iván Élanvoix",
			]);
		},
	);

	it("are none in an empty file", async () => {
		expect((await readSpreadsheet(utf8(""), "csv")).rows).toEqual([]);
	});

	it("are none in a workbook that lost its sheet", async () => {
		const { CFB } = await import("xlsx");
		const parts = CFB.read(new Uint8Array(await workbookOf([], "xlsx")), {
			type: "array",
		});
		const book = CFB.find(parts, "/xl/workbook.xml");
		if (book === null) throw new Error("the workbook has no list of sheets");
		const list = new TextDecoder().decode(Uint8Array.from(book.content));
		const broken = list.replace(/<sheets>.*<\/sheets>/, "<sheets></sheets>");
		book.content = [...new TextEncoder().encode(broken)];
		book.size = book.content.length;
		const bytes = CFB.write(parts, { fileType: "zip", type: "array" });
		const read = await readSpreadsheet(Uint8Array.from(bytes).buffer, "xlsx");
		expect(read.rows).toEqual([]);
	});

	it("show the error that stands in a cell, as the sheet does", async () => {
		const bytes = await workbookOf(
			[
				{ t: "e", v: 15 },
				{ t: "e", v: 42 },
			],
			"xlsx",
		);
		expect((await read("Value", bytes, "xlsx")).texts).toEqual([
			"#VALUE!",
			"#N/A",
		]);
	});

	it("end where the sheet has nothing more to show", async () => {
		const xlsx = await import("xlsx");
		const sheet = xlsx.utils.aoa_to_sheet([
			["Reference", "Name", " "],
			["1", "Zoë Müller", "", " "],
		]);
		const workbook = xlsx.utils.book_new();
		xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
		const bytes = xlsx.write(workbook, { bookType: "xlsx", type: "array" });
		const { titles, rows } = await readSpreadsheet(bytes, "xlsx");
		expect(titles).toEqual(["Reference", "Name"]);
		expect(rows).toEqual([{ rowNumber: 2, cells: ["1", "Zoë Müller"] }]);
	});
});

describe("a file that Excel would not show as one list", () => {
	it("is refused when it has more than one sheet", async () => {
		const xlsx = await import("xlsx");
		const workbook = xlsx.utils.book_new();
		for (const name of ["Customers", "Notes"])
			xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([]), name);
		const bytes = xlsx.write(workbook, { bookType: "xlsx", type: "array" });
		await expect(readSpreadsheet(bytes, "xlsx")).rejects.toThrow(
			"This file has more than one sheet. Keep only the sheet with your customers.",
		);
	});

	it("is refused when it has more than 64 columns", async () => {
		const titles = Array.from({ length: 65 }, (_, n) => `Title ${n}`);
		const tooWide = utf8(`${titles.join(",")}\n1`);
		await expect(readSpreadsheet(tooWide, "csv")).rejects.toThrow(
			"This file has more than 64 columns. Delete the ones you don't need.",
		);
		const allowed = utf8(`${titles.slice(1).join(",")}\n1`);
		expect((await readSpreadsheet(allowed, "csv")).titles).toHaveLength(64);
	});
});

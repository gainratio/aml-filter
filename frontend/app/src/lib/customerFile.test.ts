/** Which files are taken, and the one sentence for each that is not. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { openCustomerFile, readCustomerFile } from "./customerFile";

const CANNOT_OPEN =
	"We can't open this file. Save it in Excel as .xlsx, without a password.";
const NO_CUSTOMERS = "There are no customers in this file.";
const NO_TITLES =
	"We can't find the customer numbers or names. In the first row of your file, call those columns “Reference” and “Name”.";

class FakeFileWorker {
	static last: FakeFileWorker | null = null;
	readonly listeners = new Map<string, (event: MessageEvent) => void>();
	readonly terminate = vi.fn();
	readonly postMessage = vi.fn();

	constructor() {
		FakeFileWorker.last = this;
	}

	addEventListener(
		type: string,
		listener: (event: MessageEvent) => void,
	): void {
		this.listeners.set(type, listener);
	}

	emit(type: string, data?: unknown): void {
		this.listeners.get(type)?.({ data } as MessageEvent);
	}
}

const fileOf = (content: BlobPart, name: string) => new File([content], name);
const csv = (...lines: string[]) => fileOf(lines.join("\n"), "customers.csv");

/** The columns that a CSV with these titles is read by. */
async function columnsOf(...titles: string[]) {
	const values = titles.map((_, n) => `value ${n}`);
	const file = csv(titles.join(","), values.join(","));
	return (await openCustomerFile(file)).columns;
}

describe("the columns of a customer file", () => {
	it.each([
		["Reference", "Name"],
		["customer_reference", "name"],
		["Customer Number", "Customer Name"],
		["Customer No.", "Full name"],
		["Customer #", "Client name"],
		["Client ID", "Name"],
		["Account number", "Account name"],
		["Ref.", "NAME"],
		["Reference no", "Name (first and last)"],
	])("are found under the titles %s and %s", async (reference, name) => {
		const { at, unused } = await columnsOf("Phone", reference, name);
		expect([at.customer_reference, at.name]).toEqual([1, 2]);
		expect(unused).toEqual(["Phone"]);
	});

	it.each(["DOB", "Date of Birth (DD/MM/YYYY)", "Birth date [dd.mm.yyyy]"])(
		"are found when the title says how to write it: %s",
		async (title) => {
			const { at } = await columnsOf("Reference", "Name", title);
			expect(at.dob).toBe(2);
		},
	);

	it("are the ones with the surest title, and the others are named", async () => {
		const { at, unused } = await columnsOf(
			"Customer ID",
			"Customer name",
			"Name",
			"Reference",
			"Name",
		);
		expect([at.customer_reference, at.name]).toEqual([3, 2]);
		expect(unused).toEqual(["Customer ID", "Customer name", "a second “Name”"]);
	});

	it("are named as unused without a title too, as in a file that counts its rows", async () => {
		const { at, unused } = await columnsOf("", "Reference", "Name");
		expect([at.customer_reference, at.name]).toEqual([1, 2]);
		expect(unused).toEqual(["a column without a title"]);
	});

	it("are not named as unused when they are empty", async () => {
		const file = csv("Reference,Name,Phone", "1,Zoë Müller,");
		expect((await openCustomerFile(file)).columns.unused).toEqual([]);
	});

	it.each([
		["Name,Date of Birth"],
		["Reference,Nombre"],
		["Номер,Ім'я"],
		["No.,Name"],
		["Customer No.,Last name,First name"],
	])("are asked for in one sentence when the titles are %s", async (titles) => {
		await expect(openCustomerFile(csv(titles, "1,2,3"))).rejects.toThrow(
			NO_TITLES,
		);
	});
});

describe("a file without customers", () => {
	it.each([
		["is empty", [""]],
		["has only its titles", ["Reference,Name", "", ","]],
	])("says so when it %s", async (_, lines) => {
		await expect(openCustomerFile(csv(...lines))).rejects.toThrow(NO_CUSTOMERS);
	});
});

describe("a file we can't take", () => {
	it.each(["customers.txt", "customers.xlsm", "customers"])(
		"is named by its kind: %s",
		async (name) => {
			await expect(openCustomerFile(fileOf("x", name))).rejects.toThrow(
				"Use a .csv, .xls, or .xlsx file",
			);
		},
	);

	it.each([
		["a web page that is called .xls", "<table><td>1</td></table>", "old.xls"],
		["a text that is called .xlsx", "Reference,Name", "customers.xlsx"],
		["a workbook that arrived only in part", "PK\u0003\u0004", "half.xlsx"],
	])("is %s", async (_, content, name) => {
		await expect(openCustomerFile(fileOf(content, name))).rejects.toThrow(
			CANNOT_OPEN,
		);
	});

	it("is larger than 10 MB", async () => {
		const bytes = new Uint8Array(10 * 1024 * 1024 + 1);
		await expect(
			openCustomerFile(fileOf(bytes, "customers.csv")),
		).rejects.toThrow("This file is larger than 10 MB. Split it.");
	});

	it("is a CSV that is not text", async () => {
		await expect(openCustomerFile(csv("a\0b"))).rejects.toThrow(
			"We can't read the letters in this file",
		);
	});
});

describe("the Worker that reads the file", () => {
	const file = csv("Reference,Name", "1,Zoë Müller");

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		FakeFileWorker.last = null;
	});

	it("gets the file, and its answer is the sheet", async () => {
		vi.stubGlobal("Worker", FakeFileWorker);
		const reading = readCustomerFile(file);
		expect(FakeFileWorker.last?.postMessage).toHaveBeenCalledWith(file);
		const sheet = await openCustomerFile(file);
		FakeFileWorker.last?.emit("message", { sheet });
		await expect(reading).resolves.toEqual(sheet);
		expect(FakeFileWorker.last?.terminate).toHaveBeenCalledOnce();
	});

	it("passes on why a file is refused", async () => {
		vi.stubGlobal("Worker", FakeFileWorker);
		const reading = readCustomerFile(file);
		FakeFileWorker.last?.emit("message", { refusal: NO_CUSTOMERS });
		await expect(reading).rejects.toThrow(NO_CUSTOMERS);
	});

	it.each(["error", "messageerror"])(
		"can't open the file when it ends in %s",
		async (event) => {
			vi.stubGlobal("Worker", FakeFileWorker);
			const reading = readCustomerFile(file);
			FakeFileWorker.last?.emit(event);
			await expect(reading).rejects.toThrow(CANNOT_OPEN);
			expect(FakeFileWorker.last?.terminate).toHaveBeenCalledOnce();
		},
	);

	it("is stopped when it takes longer than 30 seconds", async () => {
		vi.useFakeTimers();
		vi.stubGlobal("Worker", FakeFileWorker);
		const refusal = expect(readCustomerFile(file)).rejects.toThrow(CANNOT_OPEN);
		await vi.advanceTimersByTimeAsync(29_999);
		expect(FakeFileWorker.last?.terminate).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await refusal;
		expect(FakeFileWorker.last?.terminate).toHaveBeenCalledOnce();
	});
});

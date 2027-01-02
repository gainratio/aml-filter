// What a person sees between choosing a customer file and its result: the first
// rows, the rows that stay out, and a question where the file leaves one open.
// The importer is the real one; only the customer database is mocked.

import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerResponse } from "../lib/api";
import { apiClient } from "../lib/api";
import { openCustomerFile } from "../lib/customerFile";
import { ImportsProvider } from "../lib/imports";
import { saveFile } from "../lib/saveFile";
import { importedCustomer } from "../test/customers";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import { CustomersPage } from "./CustomersPage";

const TODAY = "2027-01-01";

/** The stamp of the lists that are loaded; empty when all are switched off. */
const device = vi.hoisted(() => ({ lists: "" }));

vi.mock("../lib/saveFile", () => ({ saveFile: vi.fn() }));
vi.mock("../lib/api", () => ({
	apiClient: {
		listCustomers: vi.fn(),
		importCustomers: vi.fn(),
		undoImport: vi.fn(),
		listReviewMatches: vi.fn(),
	},
}));
vi.mock("../lib/workstation", () => ({
	workstation: vi.fn(async () => ({
		watchlistVersion: () => device.lists,
		engineBoot: async () => undefined,
		catalogLists: async () => publishedLists(TODAY),
		reachedWebsite: () => true,
	})),
}));

const mockClient = vi.mocked(apiClient);

const TAMSIN = importedCustomer({
	customer_reference: "123",
	name: "Tamsin Wexleyplume",
	country: null,
	dob: null,
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T18:00:00Z`) });
	device.lists = stampOf(publishedLists(TODAY));
	mockClient.listReviewMatches.mockResolvedValue([]);
	mockClient.importCustomers.mockResolvedValue({
		customers: [],
		screening: { customersScanned: 1, newHits: 0, clearedHits: 0 },
	});
});

afterEach(() => {
	vi.useRealTimers();
});

async function renderPage(...customers: CustomerResponse[]) {
	mockClient.listCustomers.mockResolvedValue(customers);
	const app = render(<CustomersPage />, { wrapper: ImportsProvider });
	await screen.findByText(`Customers (${customers.length})`);
	return {
		goElsewhere: () => app.rerender(<p>Another page of the app</p>),
		comeBack: () => app.rerender(<CustomersPage />),
	};
}

const fileInput = () => screen.getByLabelText("Customer spreadsheet");

/** Choose a CSV with these lines; `encoding` is how the program saved it. */
function chooseCsv(lines: string[], encoding: BufferEncoding = "utf8"): void {
	const bytes = Uint8Array.from(Buffer.from(lines.join("\n"), encoding));
	fireEvent.change(fileInput(), {
		target: { files: [new File([bytes], "customers.csv")] },
	});
}

const preview = () =>
	screen.findByRole("region", { name: "Review customer import" });

/** The texts of the rows below the titles. */
function rowsIn(region: HTMLElement): string[][] {
	const [, ...rows] = within(region).getAllByRole("row");
	return rows.map((row) =>
		within(row)
			.getAllByRole("cell")
			.map((cell) => cell.textContent),
	);
}

/** What the page shows once the import is through. */
const result = () => screen.findByRole("region", { name: "Import finished" });

const press = (region: HTMLElement, button: string) =>
	fireEvent.click(within(region).getByRole("button", { name: button }));

const leftOutIn = (region: HTMLElement) =>
	within(within(region).getByRole("list", { name: "Left out" }))
		.getAllByRole("listitem")
		.map((item) => item.textContent);

/** The customers that "Import" hands to the database. */
async function imported(region: HTMLElement, button: string) {
	press(region, button);
	await result();
	return mockClient.importCustomers.mock.calls[0]?.[0];
}

async function importFile(lines: string[], button: string) {
	chooseCsv(lines);
	press(await preview(), button);
}

describe("the preview of a customer import", () => {
	it("shows the first five customers as they will be saved, before anything is", async () => {
		await renderPage();
		chooseCsv([
			"Reference,Name,Country,Date of Birth",
			"00123,Žofie Křížkovská,cz,1980-03-04",
			"R-2,Дмитрий Выдуманный,,",
			...[3, 4, 5, 6, 7].map((n) => `R-${n},Customer ${n},,`),
		]);

		const region = await preview();
		expect(rowsIn(region)).toEqual([
			["00123", "Žofie Křížkovská", "CZ", "4 March 1980"],
			["R-2", "Дмитрий Выдуманный", "—", "—"],
			["R-3", "Customer 3", "—", "—"],
			["R-4", "Customer 4", "—", "—"],
			["R-5", "Customer 5", "—", "—"],
		]);
		expect(within(region).getByText("and 2 more")).toBeInTheDocument();
		expect(
			within(region).getByText("7 ready · 0 duplicates skipped · 0 left out"),
		).toBeInTheDocument();
		expect(mockClient.importCustomers).not.toHaveBeenCalled();
	});

	it("names every row that stays out, and why", async () => {
		await renderPage(TAMSIN);
		chooseCsv([
			"Reference,Name",
			"123,Boris Vymyshlyenny",
			"R-2,",
			"123,TAMSIN WEXLEYPLUME",
			"00123,Zoë Müller",
		]);

		const region = await preview();
		expect(
			within(region).getByText("1 ready · 1 duplicate skipped · 2 left out"),
		).toBeInTheDocument();
		expect(leftOutIn(region)).toEqual([
			"Row 2 · Boris Vymyshlyenny: The reference 123 already belongs to Tamsin Wexleyplume.",
			"Row 3: The name is missing.",
		]);
		expect(await imported(region, "Import 1 customer")).toEqual([
			expect.objectContaining({
				customer_reference: "00123",
				name: "Zoë Müller",
			}),
		]);
	});

	it("lists all rows that stay out, however many there are", async () => {
		await renderPage();
		chooseCsv([
			"Reference,Name",
			...Array.from({ length: 130 }, (_, n) => `R-${n},`),
		]);

		const region = await preview();
		expect(leftOutIn(region)).toHaveLength(130);
		expect(within(region).queryByRole("table")).toBeNull();
		expect(
			within(region).getByRole("button", { name: "Import 0 customers" }),
		).toBeDisabled();
	});

	it("names the columns that nobody reads, in case half of the name is there", async () => {
		await renderPage();
		chooseCsv([
			"Reference,Customer name,Surname,Phone",
			"R-1,Ivan,Fakovich,555 0101",
		]);

		expect(
			within(await preview()).getByText(
				"Not used: Surname, Phone. The whole name has to be in the column “Customer name”.",
			),
		).toBeInTheDocument();
	});

	it("says in one sentence what stays behind in a file that AML-Filter exported", async () => {
		await renderPage();
		chooseCsv([
			"customer_reference,name,kyc_risk_rating,screening_result,created_at,Surname",
			"R-1,Ivan,HIGH,No matches,2026-07-19T10:00:00Z,Fakovich",
		]);

		const region = await preview();
		expect(
			within(region).getByText(
				"Status, risk and earlier results in this file are not imported. Every customer is checked again.",
			),
		).toBeInTheDocument();
		expect(
			within(region).getByText(
				"Not used: Surname. The whole name has to be in the column “name”.",
			),
		).toBeInTheDocument();
	});

	it("names a column of another program, even when our export has one of that name", async () => {
		await renderPage();
		chooseCsv(["Reference,Name,created_at", "R-1,Zoë Müller,2026-07-19"]);

		const region = await preview();
		expect(within(region).getByText(/^Not used: created_at\./)).toBeVisible();
		expect(within(region).queryByText(/are not imported/)).toBeNull();
	});

	it("says nothing about columns when all are read", async () => {
		await renderPage();
		chooseCsv(["Reference,Name", "R-1,Zoë Müller"]);

		expect(within(await preview()).queryByText(/^Not used/)).toBeNull();
	});

	it("says that the first import takes longer, and no later one", async () => {
		const FIRST = "The first time, this can take a minute or two.";
		const { goElsewhere } = await renderPage();
		chooseCsv(["Reference,Name", "R-1,Zoë Müller"]);
		expect(within(await preview()).getByText(FIRST)).toBeInTheDocument();
		goElsewhere();

		await renderPage(TAMSIN);
		chooseCsv(["Reference,Name", "R-1,Zoë Müller"]);
		expect(within(await preview()).queryByText(FIRST)).toBeNull();
	});

	it("gives way to the reason when a file cannot be read", async () => {
		await renderPage();
		chooseCsv(["Reference,Name", "R-1,Zoë Müller"]);
		await preview();

		chooseCsv(["Reference,Name", "R-2,\0"]);
		expect(
			await screen.findByText(/^Error: We can't read the letters in this file/),
		).toBeInTheDocument();
		expect(screen.queryByRole("region", { name: /import/i })).toBeNull();
	});

	it("saves nothing when the import is cancelled", async () => {
		await renderPage();
		chooseCsv(["Reference,Name", "R-1,Zoë Müller"]);

		fireEvent.click(
			within(await preview()).getByRole("button", { name: "Cancel import" }),
		);
		expect(screen.queryByRole("region", { name: /import/i })).toBeNull();
		expect(mockClient.importCustomers).not.toHaveBeenCalled();
	});
});

describe("birth dates that can be read two ways", () => {
	const DATED = ["Reference,Name,DOB", "R-1,Zoë Müller,04/03/1980"];

	it("are asked about once, and nothing can be imported before the answer", async () => {
		await renderPage();
		chooseCsv(DATED);

		const region = await preview();
		const question = within(region).getByRole("group", {
			name: "These birth dates can be read two ways. What does 04/03/1980 mean in this file?",
		});
		expect(within(region).queryByRole("table")).toBeNull();
		expect(
			within(region).queryByRole("button", { name: /^Import/ }),
		).toBeNull();

		fireEvent.click(within(question).getByLabelText("3 April 1980"));
		expect(rowsIn(region)).toEqual([
			["R-1", "Zoë Müller", "—", "3 April 1980"],
		]);

		fireEvent.click(within(question).getByLabelText("4 March 1980"));
		expect(rowsIn(region)).toEqual([
			["R-1", "Zoë Müller", "—", "4 March 1980"],
		]);
		expect(await imported(region, "Import 1 customer")).toEqual([
			expect.objectContaining({ dob: "1980-03-04" }),
		]);
	});

	it.each([
		["31/12/1971", "3 April 1971", "4 March 1971"],
		["12/31/1971", "4 March 1971", "3 April 1971"],
	])(
		"are answered by %s, which the page shows, and a person can say otherwise",
		async (proof, proven, other) => {
			await renderPage();
			chooseCsv([
				"Reference,Name,DOB",
				"R-1,José García,03/04/1971",
				`R-2,Zoë Müller,${proof}`,
			]);

			const region = await preview();
			expect(
				within(region).getByLabelText(
					`${proven}, because of ${proof} in row 3`,
				),
			).toBeChecked();
			expect(rowsIn(region).map((row) => row[3])).toEqual([
				proven,
				"31 December 1971",
			]);

			fireEvent.click(within(region).getByLabelText(other));
			expect(rowsIn(region).map((row) => row[3])).toEqual([
				other,
				"31 December 1971",
			]);
		},
	);

	it("stay out by name when other dates in the file prove both ways", async () => {
		await renderPage();
		chooseCsv([
			"Reference,Name,DOB",
			"R-1,Zoë Müller,31/12/1971",
			"R-2,Tamsin Wexleyplume,12/31/1971",
			"R-3,José García,03/04/1971",
		]);

		const region = await preview();
		expect(within(region).queryByRole("radio")).toBeNull();
		expect(rowsIn(region).map((row) => row[1])).toEqual([
			"Zoë Müller",
			"Tamsin Wexleyplume",
		]);
		expect(leftOutIn(region)).toEqual([
			expect.stringMatching(/^Row 4 · José García: “03\/04\/1971” can be 3/),
		]);
	});

	it("do not include dates that start with the year", async () => {
		await renderPage();
		chooseCsv(["Reference,Name,DOB", "R-1,Zoë Müller,1971-04-03"]);

		const region = await preview();
		expect(rowsIn(region)).toEqual([
			["R-1", "Zoë Müller", "—", "3 April 1971"],
		]);
		expect(within(region).queryByRole("radio")).toBeNull();
	});

	it("are asked about again in the next file", async () => {
		await renderPage();
		chooseCsv(DATED);
		fireEvent.click(within(await preview()).getByLabelText("4 March 1980"));
		expect(rowsIn(await preview())).toHaveLength(1);

		chooseCsv(["Reference,Name,DOB", "R-2,José García,05/06/1990"]);
		expect(await screen.findByLabelText("5 June 1990")).not.toBeChecked();
		expect(screen.getByLabelText("6 May 1990")).not.toBeChecked();
	});
});

describe("letters that may be wrong", () => {
	const QUESTION =
		"Some letters in this file may be wrong. Do these names look right?";

	it("are shown in a few names, and a yes goes on to the preview", async () => {
		await renderPage();
		chooseCsv(
			["Reference,Name", "R-1,Tamsin Wexleyplume", "R-2,José García"],
			"latin1",
		);

		const region = await preview();
		expect(within(region).getByText(QUESTION)).toBeInTheDocument();
		expect(within(region).getByText("José García")).toBeInTheDocument();
		expect(within(region).queryByRole("table")).toBeNull();

		fireEvent.click(
			within(region).getByRole("button", { name: "Yes, they look right" }),
		);
		expect(within(region).queryByText(QUESTION)).toBeNull();
		expect(rowsIn(region)).toEqual([
			["R-1", "Tamsin Wexleyplume", "—", "—"],
			["R-2", "José García", "—", "—"],
		]);
		expect(await imported(region, "Import 2 customers")).toHaveLength(2);
	});

	it("stop the import when they are wrong, and the page says how to save the file", async () => {
		await renderPage();
		// "Łucja Brzęczyk" in the alphabet of a Polish Windows.
		chooseCsv(["Reference,Name", "R-1,\xa3ucja Brz\xeaczyk"], "latin1");

		const region = await preview();
		expect(within(region).getByText("£ucja Brzêczyk")).toBeInTheDocument();
		fireEvent.click(
			within(region).getByRole("button", { name: "No, letters are wrong" }),
		);
		expect(screen.queryByRole("region", { name: /import/i })).toBeNull();
		expect(
			screen.getByText(
				"Error: We can't read the letters in this file, so nothing was imported. Save it again as an Excel workbook (.xlsx) or as “CSV UTF-8”, then import that file.",
			),
		).toBeInTheDocument();
		expect(mockClient.importCustomers).not.toHaveBeenCalled();
	});

	it("are asked about when a word ends in a question mark, which can be a firm's own", async () => {
		await renderPage();
		chooseCsv(["Reference,Name", "R-1,Guess? Inc.", "R-2,Zoë Müller"]);

		const region = await preview();
		expect(within(region).getByText(QUESTION)).toBeInTheDocument();
		expect(within(region).getByText("Guess? Inc.")).toBeInTheDocument();
		expect(within(region).queryByText("Zoë Müller")).toBeNull();
		press(region, "Yes, they look right");
		expect(rowsIn(region)[0]).toEqual(["R-1", "Guess? Inc.", "—", "—"]);
	});

	it("come first when the dates raise a question too", async () => {
		await renderPage();
		chooseCsv(["Reference,Name,DOB", "R-1,José García,04/03/1980"], "latin1");

		const region = await preview();
		expect(within(region).queryByRole("radio")).toBeNull();
		fireEvent.click(
			within(region).getByRole("button", { name: "Yes, they look right" }),
		);
		fireEvent.click(within(region).getByLabelText("4 March 1980"));
		expect(rowsIn(region)).toEqual([
			["R-1", "José García", "—", "4 March 1980"],
		]);
	});
});

describe("the result of an import", () => {
	const MIXED = [
		"Reference,Name,Date of birth",
		"00123,Zoë Müller,1980-03-04",
		"123,Tamsin Wexleyplume,",
		...Array.from({ length: 12 }, (_, n) => `R-${n},,1980-03-04`),
	];
	const LEFT_OUT =
		"These 12 were left out and are not checked. Correct them in your file and import it again.";

	it("counts who is saved and checked, and lists everybody who is not", async () => {
		await renderPage(TAMSIN);
		await importFile(MIXED, "Import 1 customer");

		const region = await result();
		expect(within(region).getByRole("status")).toHaveTextContent(
			"1 customer is saved and checked. The results are in the table below. 1 duplicate was skipped.",
		);
		expect(within(region).getByText(LEFT_OUT)).toBeInTheDocument();
		const rows = leftOutIn(region);
		expect(rows).toHaveLength(12);
		expect(rows[11]).toBe("Row 15: The name is missing.");
		expect(screen.queryByRole("region", { name: /review/i })).toBeNull();
		expect(mockClient.listCustomers).toHaveBeenCalledTimes(2);
	});

	it("is one line when everybody came in, and doesn't look like an all-clear", async () => {
		await renderPage();
		await importFile(
			["Reference,Name", "1,Zoë Müller", "2,José García"],
			"Import 2 customers",
		);

		const region = await result();
		const line = within(region).getByRole("status");
		expect(line).toHaveTextContent(
			/^2 customers are saved and checked\. The results are in the table below\.$/,
		);
		expect(line).not.toHaveClass("alert-success");
		expect(within(region).queryByRole("list")).toBeNull();
		expect(within(region).queryByRole("button", { name: /^Save/ })).toBeNull();
	});

	it("never says checked when the check did not finish", async () => {
		mockClient.importCustomers.mockResolvedValue({
			customers: [],
			screening: null,
		});
		await renderPage();
		await importFile(["Reference,Name", "1,Zoë Müller"], "Import 1 customer");

		expect(within(await result()).getByRole("status")).toHaveTextContent(
			/^1 customer is saved, but not checked yet\.$/,
		);
	});

	it("names the lists that the check left out, as it does on a phone", async () => {
		device.lists = stampOf([publishedList("OFAC_SDN", TODAY)]);
		await renderPage();
		await importFile(["Reference,Name", "1,Zoë Müller"], "Import 1 customer");

		const line = within(await result()).getByRole("status");
		expect(line).toHaveTextContent(
			/^1 customer is saved and checked\. The UN, EU and UK lists were not searched\. The results are in the table below\.$/,
		);
		expect(line).toHaveClass("alert-warning");
	});

	it("never says checked when every list is switched off", async () => {
		device.lists = "";
		await renderPage();
		await importFile(["Reference,Name", "1,Zoë Müller"], "Import 1 customer");

		expect(within(await result()).getByRole("status")).toHaveTextContent(
			/^1 customer is saved, but not checked yet\. No list was searched\.$/,
		);
	});

	it("offers the rows that were left out as a file, with the person's own columns", async () => {
		await renderPage();
		await importFile(
			["Customer number,Name,Phone", "00123,Zoë Müller,", "00124,,555 0101"],
			"Import 1 customer",
		);

		const region = await result();
		expect(
			within(region).getByText(
				"This row was left out, and its customer is not checked. Correct it in your file and import it again.",
			),
		).toBeInTheDocument();
		expect(
			within(region).getByText(
				"This result stays until you dismiss it, close or reload the page, or import another file. After that, the import can't be undone.",
			),
		).toBeInTheDocument();
		press(region, "Save this row as a file");

		await vi.waitFor(() => expect(saveFile).toHaveBeenCalled());
		const [file, name] = vi.mocked(saveFile).mock.calls[0] ?? [];
		expect(name).toBe("customers-left-out.xlsx");
		const saved = await openCustomerFile(new File([file ?? ""], "saved.xlsx"));
		expect(saved.titles).toEqual(["Customer number", "Name", "Phone"]);
		expect(saved.rows.map(({ cells }) => cells)).toEqual([
			["00124", "", "555 0101"],
		]);
	});

	it("is still there after a look at another page", async () => {
		const { goElsewhere, comeBack } = await renderPage();
		await importFile(MIXED, "Import 2 customers");
		await result();

		goElsewhere();
		expect(screen.queryByText(LEFT_OUT)).toBeNull();
		comeBack();
		expect(leftOutIn(await result())).toHaveLength(12);
	});

	it("appears, with its customers, when the import ends while the person is elsewhere", async () => {
		let finish = () => {};
		mockClient.importCustomers.mockReturnValue(
			new Promise((resolve) => {
				finish = () => resolve({ customers: [], screening: null });
			}),
		);
		const { goElsewhere, comeBack } = await renderPage();
		await importFile(MIXED, "Import 2 customers");
		goElsewhere();
		comeBack();
		await screen.findByText("Customers (0)");

		mockClient.listCustomers.mockResolvedValue([TAMSIN]);
		finish();
		expect(leftOutIn(await result())).toHaveLength(12);
		expect(await screen.findByText("Customers (1)")).toBeInTheDocument();
	});

	it("is awaited as a check that is running, by whoever comes back too early", async () => {
		let finish = () => {};
		mockClient.importCustomers.mockReturnValue(
			new Promise((resolve) => {
				finish = () => resolve({ customers: [], screening: null });
			}),
		);
		const { goElsewhere, comeBack } = await renderPage();
		await importFile(MIXED, "Import 2 customers");
		goElsewhere();
		mockClient.listCustomers.mockResolvedValue([TAMSIN]);
		comeBack();

		expect(await screen.findByText("Checking 1 customer…")).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Check \d/ })).toBeNull();

		finish();
		await result();
		expect(screen.queryByText("Checking 1 customer…")).toBeNull();
	});

	it("makes room for the next file, and is back when that one is cancelled", async () => {
		await renderPage();
		await importFile(MIXED, "Import 2 customers");
		await result();

		chooseCsv(["Reference,Name", "R-1,José García"]);
		const next = await preview();
		expect(screen.queryByText(LEFT_OUT)).toBeNull();
		press(next, "Cancel import");
		expect(leftOutIn(await result())).toHaveLength(12);
	});

	it("goes away when the person is done with it", async () => {
		await renderPage();
		await importFile(MIXED, "Import 2 customers");

		press(await result(), "Dismiss");
		expect(screen.queryByText(LEFT_OUT)).toBeNull();
	});

	it("comes before another file can be chosen, also after a look at another page", async () => {
		let finish = () => {};
		mockClient.importCustomers.mockReturnValue(
			new Promise((resolve) => {
				finish = () => resolve({ customers: [], screening: null });
			}),
		);
		const { goElsewhere, comeBack } = await renderPage();
		const button = () =>
			screen.getByRole("button", { name: "Import CSV/XLS/XLSX" });
		await importFile(MIXED, "Import 2 customers");
		expect(button()).toBeDisabled();
		expect(fileInput()).toBeDisabled();

		goElsewhere();
		comeBack();
		expect(button()).toBeDisabled();
		expect(fileInput()).toBeDisabled();

		finish();
		await result();
		expect(button()).toBeEnabled();
		expect(fileInput()).toBeEnabled();
	});
});

describe("undoing an import", () => {
	const ZOE = importedCustomer({
		customer_id: "c-1",
		customer_reference: "1",
		name: "Zoë Müller",
	});
	const JOSE = importedCustomer({
		customer_id: "c-2",
		customer_reference: "2",
		name: "José García",
	});
	const sure = vi.spyOn(window, "confirm");

	beforeEach(() => {
		sure.mockReturnValue(true);
	});

	/** Zoë and José came in from a file, and the result is on the page. */
	async function afterImport(): Promise<HTMLElement> {
		await renderPage();
		mockClient.importCustomers.mockResolvedValue({
			customers: [ZOE, JOSE],
			screening: { customersScanned: 2, newHits: 0, clearedHits: 0 },
		});
		mockClient.listCustomers.mockResolvedValue([ZOE, JOSE]);
		await importFile(
			["Reference,Name", "1,Zoë Müller", "2,José García"],
			"Import 2 customers",
		);
		return result();
	}

	const undone = () => screen.findByRole("region", { name: "Import undone" });

	it("takes out the customers of that import, once the person is sure", async () => {
		mockClient.undoImport.mockResolvedValue({ takenOut: 2, staying: [] });
		const region = await afterImport();
		mockClient.listCustomers.mockResolvedValue([]);
		press(region, "Undo this import");

		expect(within(await undone()).getByRole("status")).toHaveTextContent(
			/^2 customers were taken out\. You can import the file again\.$/,
		);
		expect(sure).toHaveBeenCalledWith(
			"Take the 2 customers of this import out again? Anyone you have changed or decided about since then stays.",
		);
		expect(mockClient.undoImport).toHaveBeenCalledWith(["c-1", "c-2"]);
		expect(await screen.findByText("Customers (0)")).toBeInTheDocument();
		expect(
			screen.queryByRole("region", { name: "Import finished" }),
		).toBeNull();
	});

	it("names whoever stays, because somebody has worked on them", async () => {
		mockClient.undoImport.mockResolvedValue({ takenOut: 1, staying: [JOSE] });
		press(await afterImport(), "Undo this import");

		const region = await undone();
		expect(within(region).getByRole("status")).toHaveTextContent(
			/^1 customer was taken out\. You can import the file again\.$/,
		);
		expect(
			within(region).getByText(
				"This customer stays, because somebody has changed them or decided something about them since the import:",
			),
		).toBeInTheDocument();
		expect(
			within(within(region).getByRole("list", { name: "Staying" }))
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual(["2 · José García"]);
	});

	it("says so when somebody has worked on all of them", async () => {
		mockClient.undoImport.mockResolvedValue({
			takenOut: 0,
			staying: [ZOE, JOSE],
		});
		press(await afterImport(), "Undo this import");

		const region = await undone();
		expect(within(region).getByRole("status")).toHaveTextContent(
			/^Nobody was taken out\.$/,
		);
		expect(
			within(region).getByText(
				"These 2 stay, because somebody has changed them or decided something about them since the import:",
			),
		).toBeInTheDocument();
	});

	it("leaves everything as it is when the person thinks better of it", async () => {
		sure.mockReturnValue(false);
		press(await afterImport(), "Undo this import");

		expect(mockClient.undoImport).not.toHaveBeenCalled();
		expect(await result()).toBeInTheDocument();
	});

	it("keeps the result, and the button, when it does not work", async () => {
		mockClient.undoImport.mockRejectedValue(new Error("the disk is full"));
		press(await afterImport(), "Undo this import");

		expect(await screen.findByText("Error: the disk is full")).toBeVisible();
		expect(
			within(await result()).getByRole("button", { name: "Undo this import" }),
		).toBeEnabled();
	});

	it("is over before the next file can be chosen, also on another page", async () => {
		let finish = () => {};
		mockClient.undoImport.mockReturnValue(
			new Promise((resolve) => {
				finish = () => resolve({ takenOut: 2, staying: [] });
			}),
		);
		const region = await afterImport();
		press(region, "Undo this import");

		await vi.waitFor(() => expect(fileInput()).toBeDisabled());
		expect(
			within(region).getByRole("button", { name: "Undo this import" }),
		).toBeDisabled();

		finish();
		await undone();
		expect(fileInput()).toBeEnabled();
	});
});

// What a person sees between choosing a customer file and saving it: the first
// rows, the rows that stay out, and a question where the file leaves one open.
// The importer is the real one; only the customer database is mocked.

import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerResponse } from "../lib/api";
import { apiClient } from "../lib/api";
import { CustomersPage } from "./CustomersPage";

vi.mock("../lib/api", () => ({
	apiClient: {
		listCustomers: vi.fn(),
		importCustomers: vi.fn(),
		listReviewMatches: vi.fn(),
	},
}));
vi.mock("../lib/workstation", () => ({
	workstation: vi.fn(async () => ({
		watchlistVersion: () => "wl-v1",
		engineBoot: async () => undefined,
	})),
}));

const mockClient = vi.mocked(apiClient);

const TAMSIN: CustomerResponse = {
	customer_id: "cust-1",
	tenant_id: "local",
	customer_reference: "123",
	name: "Tamsin Wexleyplume",
	country: null,
	dob: null,
	onboarding_status: "ACTIVE",
	kyc_risk_rating: "LOW",
	id_documents: [],
	onboarded_by: "alice",
	screening_entity_id: null,
	screened_at: "2026-06-06T10:00:01Z",
	screened_list_version: "wl-v1",
	created_at: "2026-06-06T10:00:00Z",
	updated_at: "2026-06-06T10:00:00Z",
};

async function renderPage(...customers: CustomerResponse[]): Promise<void> {
	mockClient.listCustomers.mockResolvedValue(customers);
	render(<CustomersPage />);
	await screen.findByText(`Customers (${customers.length})`);
}

/** Choose a CSV with these lines; `encoding` is how the program saved it. */
function chooseCsv(lines: string[], encoding: BufferEncoding = "utf8"): void {
	const bytes = Uint8Array.from(Buffer.from(lines.join("\n"), encoding));
	fireEvent.change(screen.getByLabelText("Customer spreadsheet"), {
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

/** The customers that "Import" hands to the database. */
async function imported(region: HTMLElement, button: string) {
	mockClient.importCustomers.mockResolvedValue({
		customers: [TAMSIN],
		screening: null,
	});
	fireEvent.click(within(region).getByRole("button", { name: button }));
	await screen.findByText(/^Imported/);
	return mockClient.importCustomers.mock.calls[0]?.[0];
}

describe("the preview of a customer import", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockClient.listReviewMatches.mockResolvedValue([]);
	});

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
		expect(
			within(region)
				.getAllByRole("listitem")
				.map((item) => item.textContent),
		).toEqual([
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

	it("lists ten rows that stay out and counts the others", async () => {
		await renderPage();
		chooseCsv([
			"Reference,Name",
			...Array.from({ length: 13 }, (_, n) => `R-${n},`),
		]);

		const region = await preview();
		expect(within(region).getAllByRole("listitem")).toHaveLength(10);
		expect(within(region).getByText("and 3 more")).toBeInTheDocument();
		expect(within(region).queryByRole("table")).toBeNull();
		expect(
			within(region).getByRole("button", { name: "Import 0 customers" }),
		).toBeDisabled();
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
	beforeEach(() => {
		vi.clearAllMocks();
		mockClient.listReviewMatches.mockResolvedValue([]);
	});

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
		["31/12/1971", "the day comes first", "3 April 1971"],
		["12/31/1971", "the month comes first", "4 March 1971"],
	])(
		"need no question next to %s, and the page says so: %s",
		async (settling, way, day) => {
			await renderPage();
			chooseCsv([
				"Reference,Name,DOB",
				`R-1,Zoë Müller,${settling}`,
				"R-2,José García,03/04/1971",
			]);

			const region = await preview();
			expect(within(region).queryByRole("radio")).toBeNull();
			expect(
				within(region).getByText(
					`In this file ${way}, so 03/04/1971 is ${day}.`,
				),
			).toBeInTheDocument();
			expect(rowsIn(region).map((row) => row[3])).toEqual([
				"31 December 1971",
				day,
			]);
		},
	);

	it("are asked about when other dates in the file contradict each other", async () => {
		await renderPage();
		chooseCsv([
			"Reference,Name,DOB",
			"R-1,Zoë Müller,31/12/1971",
			"R-2,Tamsin Wexleyplume,12/31/1971",
			"R-3,José García,03/04/1971",
		]);

		fireEvent.click(within(await preview()).getByLabelText("3 April 1971"));

		expect(rowsIn(await preview()).map((row) => row[3])).toEqual([
			"31 December 1971",
			"31 December 1971",
			"3 April 1971",
		]);
	});

	it("do not include dates that start with the year", async () => {
		await renderPage();
		chooseCsv(["Reference,Name,DOB", "R-1,Zoë Müller,1971-04-03"]);

		const region = await preview();
		expect(rowsIn(region)).toEqual([
			["R-1", "Zoë Müller", "—", "3 April 1971"],
		]);
		expect(within(region).queryByText(/In this file/)).toBeNull();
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

describe("letters that had to be guessed", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockClient.listReviewMatches.mockResolvedValue([]);
	});

	const QUESTION =
		"We had to guess the letters in this file. Do these names look right?";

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

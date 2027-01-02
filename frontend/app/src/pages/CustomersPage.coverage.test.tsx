// A customer row, and every message about a customer, may look clear only after
// a check of every list with none of them out of date. The fake device below
// loads lists, checks customers and stamps them the way the real one does.

import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerResponse, ReviewMatch } from "../lib/api";
import { runWatchlistSync } from "../lib/sync";
import { publishedLists, stampOf } from "../test/lists";

const NOW = new Date("2027-01-01T18:00:00Z");
const TODAY = "2027-01-01";

const device = {
	catalog: publishedLists(TODAY),
	/** The lists loaded now; a phone starts on the US list alone. */
	enabled: ["OFAC_SDN"] as ReadonlyArray<string>,
	offline: false,
	customers: [] as CustomerResponse[],
	/** What only the lists that a phone does not load at first would find. */
	foundElsewhere: [] as ReadonlyArray<ReviewMatch>,
};

const loaded = () =>
	device.catalog.filter(({ id }) => device.enabled.includes(id));

function checkAll() {
	device.customers = device.customers.map((customer) => ({
		...customer,
		screened_list_version: stampOf(loaded()),
	}));
	return {
		customersScanned: device.customers.length,
		newHits: 0,
		clearedHits: 0,
	};
}

const website = <T,>(answer: () => T): Promise<T> =>
	device.offline
		? Promise.reject(new TypeError("Failed to fetch"))
		: Promise.resolve().then(answer);

const handle = {
	watchlistVersion: () => stampOf(loaded()),
	engineBoot: vi.fn(async () => undefined),
	catalogLists: async () => device.catalog,
	reachedWebsite: () => !device.offline,
	fetchPublishedVersion: () => website(() => stampOf(loaded())),
	reloadWatchlist: async () => undefined,
	setEnabledLists: vi.fn((ids: ReadonlyArray<string>) =>
		website(() => {
			device.enabled = ids;
			return checkAll();
		}),
	),
	rescan: {
		screenCustomer: vi.fn(async () => {
			checkAll();
			return [];
		}),
		syncWatchlist: async (version: string) => ({
			changed: true,
			newRule: false,
			version,
			...checkAll(),
		}),
	},
};

vi.mock("../lib/workstation", () => ({
	workstation: vi.fn(async () => handle),
}));

vi.mock("../lib/api", () => ({
	apiClient: {
		listCustomers: vi.fn(async () => device.customers),
		listReviewMatches: vi.fn(async () =>
			device.enabled.length > 1 ? device.foundElsewhere : [],
		),
		onboardCustomer: vi.fn(async () => {
			const added = customer("NEW-1", stampOf(loaded()));
			device.customers = [...device.customers, added];
			return { ...added, match_entity_ids: [] };
		}),
	},
}));

import { CustomersPage } from "./CustomersPage";

function customer(reference: string, stamp: string | null): CustomerResponse {
	return {
		customer_id: reference,
		tenant_id: "local",
		customer_reference: reference,
		name: "Quillon Obbledorf",
		country: null,
		dob: null,
		onboarding_status: "PENDING_REVIEW",
		kyc_risk_rating: null,
		id_documents: [],
		onboarded_by: "local",
		screening_entity_id: null,
		screened_at: stamp === null ? null : "2027-01-01T10:00:00Z",
		screened_list_version: stamp,
		matches_left_out: 0,
		created_at: "2027-01-01T10:00:00Z",
		updated_at: "2027-01-01T10:00:00Z",
	};
}

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	vi.setSystemTime(NOW);
	device.catalog = publishedLists(TODAY);
	device.enabled = ["OFAC_SDN"];
	device.offline = false;
	device.foundElsewhere = [];
	device.customers = [customer("C-1", "OFAC_SDN@2027-01-01")];
});

afterEach(() => {
	vi.useRealTimers();
	vi.clearAllMocks();
});

/** The screening cell of a customer's row, once the lists are known. */
async function screeningCell(reference: string): Promise<HTMLElement> {
	return waitFor(() => {
		const row = screen.getByRole("cell", { name: reference }).closest("tr");
		const cell = row?.cells[1] as HTMLElement;
		expect(cell.textContent).not.toMatch(/loading/i);
		return cell;
	});
}

function expectNotClear(box: HTMLElement): void {
	expect(box.querySelector(".badge-success")).toBeNull();
	expect(box.textContent).not.toContain("✓");
	expect(box.textContent).not.toMatch(/No matches/);
}

/** The box that says what this device's checks leave out. */
async function listsNote(): Promise<HTMLElement> {
	return waitFor(() => {
		const note = document.querySelector<HTMLElement>(".coverage-note");
		expect(note).not.toBeNull();
		return note as HTMLElement;
	});
}

const SEARCH_ALL = "Search all 4 lists (about 22 MB the first time)";
const OTHERS_NOT_SEARCHED = "The UN, EU and UK lists were not searched.";

describe("CustomersPage — a device that checks against the US list only", () => {
	it("each row names the list that was searched, and the others stand once above them all", async () => {
		const references = ["C-1", "C-2", "C-3", "C-4", "C-5"];
		device.customers = references.map((reference) =>
			customer(reference, "OFAC_SDN@2027-01-01"),
		);
		render(<CustomersPage />);
		for (const reference of references) {
			const cell = await screeningCell(reference);
			expectNotClear(cell);
			expect(cell.textContent).toBe("⚠ US list only");
		}
		expect(screen.getAllByText(OTHERS_NOT_SEARCHED)).toHaveLength(1);
		expect(await listsNote()).toHaveTextContent(OTHERS_NOT_SEARCHED);
	});

	it("the page says so above the customers and offers the other lists", async () => {
		render(<CustomersPage />);
		const note = await listsNote();
		expect(note).toHaveTextContent("Not a full check");
		expect(note).toHaveTextContent(
			"Your customers are checked against the US list.",
		);
		fireEvent.click(within(note).getByRole("button", { name: SEARCH_ALL }));
		await waitFor(() =>
			expect(handle.setEnabledLists).toHaveBeenCalledWith([
				"OFAC_SDN",
				"UN_CONSOLIDATED",
				"EU_CONSOLIDATED",
				"UK_OFSI",
			]),
		);
		await waitFor(() =>
			expect(document.querySelector(".coverage-note")).toBeNull(),
		);
		expect(await screeningCell("C-1")).toHaveTextContent("✓ No matches");
		expect(
			screen.getByText(
				"Your customers are checked against the US, UN, EU and UK lists. Lists updated: 1 January 2027",
			),
		).toBeInTheDocument();
	});

	it("without a connection it says why, and that nothing changed", async () => {
		device.offline = true;
		render(<CustomersPage />);
		const note = await listsNote();
		fireEvent.click(within(note).getByRole("button", { name: SEARCH_ALL }));
		const alert = await within(note).findByRole("alert");
		expect(alert).toHaveTextContent("Check your internet connection");
		expect(alert).toHaveTextContent("Nothing was changed.");
		expectNotClear(await screeningCell("C-1"));
	});

	it("adding a clean customer does not read as cleared", async () => {
		render(<CustomersPage />);
		await screeningCell("C-1");
		submitNewCustomer();
		const message = await onboardMessage("NEW-1");
		expect(message).not.toHaveClass("alert-success");
		expect(message).toHaveClass("alert-warning");
		expect(message.textContent).not.toMatch(/✓|no sanctions match/i);
		expect(message).toHaveTextContent("No match on the US list.");
		expect(message).toHaveTextContent(OTHERS_NOT_SEARCHED);
	});
});

describe("CustomersPage — the message after adding a customer on that device", () => {
	async function addOne(): Promise<HTMLElement> {
		render(<CustomersPage />);
		await screeningCell("C-1");
		submitNewCustomer();
		return onboardMessage("NEW-1");
	}
	const searchAllIn = (message: HTMLElement) =>
		within(message).queryByRole("button", { name: SEARCH_ALL });

	it("offers the other lists, and turns clear when they find nothing", async () => {
		const message = await addOne();
		fireEvent.click(searchAllIn(message) as HTMLElement);
		await waitFor(() => expect(message).toHaveClass("alert-success"));
		expect(message).toHaveTextContent("Saved NEW-1: no matches found.");
		expect(searchAllIn(message)).toBeNull();
	});

	it("counts what the other lists found", async () => {
		device.foundElsewhere = [
			{ customer_id: "NEW-1", resolution_status: "PENDING" } as ReviewMatch,
		];
		const message = await addOne();
		fireEvent.click(searchAllIn(message) as HTMLElement);
		await waitFor(() =>
			expect(message).toHaveTextContent(
				"Saved NEW-1: 1 possible match to review.",
			),
		);
		expectNotClear(message);
	});

	it("says that it is working, and starts the work once", async () => {
		let finish: () => void = () => {};
		handle.setEnabledLists.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = () => resolve(checkAll());
				}),
		);
		const message = await addOne();
		fireEvent.click(searchAllIn(message) as HTMLElement);
		await waitFor(() => expect(message).toHaveTextContent("Loading the lists"));
		for (const button of screen.getAllByRole("button", { name: SEARCH_ALL })) {
			expect(button).toBeDisabled();
		}
		await act(async () => finish());
	});

	it("says why it could not get them, and a screen reader reads that once", async () => {
		const message = await addOne();
		device.offline = true;
		fireEvent.click(searchAllIn(message) as HTMLElement);
		await waitFor(() =>
			expect(message).toHaveTextContent("Check your internet connection"),
		);
		expect(message).toHaveTextContent("Nothing was changed.");
		expect(screen.getAllByRole("alert")).toHaveLength(1);
	});
});

function submitNewCustomer(): void {
	fireEvent.change(screen.getByLabelText(/customer reference/i), {
		target: { value: "NEW-1" },
	});
	fireEvent.change(screen.getByLabelText(/^name/i), {
		target: { value: "Quillon Obbledorf" },
	});
	fireEvent.submit(screen.getByRole("form", { name: /add a customer/i }));
}

async function onboardMessage(reference: string): Promise<HTMLElement> {
	const name = await screen.findByText(reference, { selector: "strong" });
	return name.closest<HTMLElement>(".alert") as HTMLElement;
}

describe("CustomersPage — every list, all up to date", () => {
	it("a clean customer and the message after adding one read as clear", async () => {
		device.enabled = device.catalog.map(({ id }) => id);
		device.customers = [customer("C-1", stampOf(device.catalog))];
		render(<CustomersPage />);
		const cell = await screeningCell("C-1");
		expect(cell.querySelector(".badge-success")).toHaveTextContent(
			"✓ No matches",
		);
		submitNewCustomer();
		expect(await onboardMessage("NEW-1")).toHaveClass("alert-success");
	});

	it("says above the green rows which US lists were not searched", async () => {
		device.enabled = device.catalog.map(({ id }) => id);
		device.customers = [customer("C-1", stampOf(device.catalog))];
		render(<CustomersPage />);
		expect(
			await screen.findByText(/OFAC's smaller lists are not included/),
		).toBeVisible();
	});
});

// A page can stay open for days while our website is out of reach. Nothing then
// loads or checks anything, so the page itself has to notice that its lists got old.
describe("CustomersPage — a page that stays open", () => {
	const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

	beforeEach(async () => {
		device.enabled = device.catalog.map(({ id }) => id);
		device.customers = [customer("C-1", stampOf(device.catalog))];
		render(<CustomersPage />);
		expect(await screeningCell("C-1")).toHaveTextContent("✓ No matches");
	});

	async function expectOldLists(): Promise<void> {
		const cell = await screeningCell("C-1");
		expectNotClear(cell);
		expect(cell).toHaveTextContent("⚠ Old lists");
		expect(await listsNote()).toHaveTextContent("Not up to date");
	}

	it("stops vouching for its rows once the lists are old", async () => {
		await act(() => vi.advanceTimersByTimeAsync(THREE_DAYS_MS));
		await expectOldLists();
	});

	it("looks at the clock again when the tab comes back into view", async () => {
		vi.setSystemTime(NOW.getTime() + THREE_DAYS_MS);
		act(() => {
			document.dispatchEvent(new Event("visibilitychange"));
		});
		await expectOldLists();
	});
});

describe("CustomersPage — lists that are out of date", () => {
	beforeEach(() => {
		device.catalog = publishedLists("2026-06-19");
		device.enabled = device.catalog.map(({ id }) => id);
		device.customers = [customer("C-1", stampOf(device.catalog))];
	});

	it("the row says so instead of an all-clear, and the date stands above the rows", async () => {
		render(<CustomersPage />);
		const cell = await screeningCell("C-1");
		expectNotClear(cell);
		expect(cell.textContent).toBe("⚠ Old lists");
		expect(await listsNote()).toHaveTextContent(
			"from 19 June 2026 (196 days old)",
		);
	});

	it("offers to look for a newer copy, and says when the website is out of reach", async () => {
		render(<CustomersPage />);
		const note = await listsNote();
		expect(note).toHaveTextContent("Not up to date");
		device.offline = true;
		fireEvent.click(
			within(note).getByRole("button", { name: "Look for a newer copy" }),
		);
		expect(await within(note).findByRole("alert")).toHaveTextContent(
			"Check your internet connection",
		);
	});
});

describe("CustomersPage — records from before this version", () => {
	it("a check that did not record its lists asks to be done again", async () => {
		device.customers = [customer("OLD-1", null)];
		render(<CustomersPage />);
		const cell = await screeningCell("OLD-1");
		expectNotClear(cell);
		expect(cell).toHaveTextContent("⚠ Check again");
		expect(cell).toHaveTextContent(
			"Not checked yet the way we compare names now.",
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Check 1 customer now" }),
		);
		await waitFor(async () =>
			expect(await screeningCell("OLD-1")).toHaveTextContent("US list only"),
		);
	});
});

describe("CustomersPage — a check that runs in the background", () => {
	it("shows up in the open page, without a reload", async () => {
		device.customers = [customer("C-1", "OFAC_SDN@2026-12-01")];
		render(<CustomersPage />);
		expect(await screeningCell("C-1")).toHaveTextContent("Check again");
		await act(async () => {
			await runWatchlistSync(handle as never);
		});
		await waitFor(async () =>
			expect(await screeningCell("C-1")).toHaveTextContent("US list only"),
		);
	});
});

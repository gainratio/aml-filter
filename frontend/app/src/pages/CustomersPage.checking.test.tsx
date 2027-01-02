// What the Customers page says while customers are being checked, right after,
// and when a check found more matches than it can show at once. The fake device
// below keeps lists, customers and matches the way the real one does.

import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	WATCHLIST_POLL_INTERVAL_MS,
	WorkstationGate,
} from "../components/WorkstationGate";
import type { CustomerResponse, ReviewMatch } from "../lib/api";
import { whileChecking } from "../lib/checking";
import { checkForAllPages, runWatchlistSync } from "../lib/sync";
import { publishedLists, stampOf } from "../test/lists";

const YESTERDAY = publishedLists("2026-12-31");
const TODAY = publishedLists("2027-01-01");

const device = {
	published: TODAY,
	loaded: TODAY,
	customers: [] as CustomerResponse[],
	matches: [] as ReviewMatch[],
	/** What the next check finds, and how many more than it has room for. */
	finds: [] as ReviewMatch[],
	leftOut: 0,
	/** Reading the matches waits for this, to look at the page half-way. */
	reading: Promise.resolve(),
	/** And so does the first check of a customer who was just added. */
	firstCheck: Promise.resolve(),
};

async function check() {
	device.matches = device.finds;
	device.customers = device.customers.map((customer) => ({
		...customer,
		screened_list_version: stampOf(device.loaded),
		matches_left_out: device.leftOut,
	}));
	return [];
}

const handle = {
	store: { getSetting: vi.fn(async () => "Avery Analyst") },
	engineBoot: async () => undefined,
	watchlistVersion: () => stampOf(device.loaded),
	catalogLists: async () => device.published,
	reachedWebsite: () => true,
	fetchPublishedVersion: async () => stampOf(device.published),
	reloadWatchlist: async () => {
		device.loaded = device.published;
	},
	rescan: {
		screenCustomer: vi.fn(check),
		syncWatchlist: vi.fn(async (version: string) => {
			await check();
			return {
				changed: false,
				newRule: false,
				version,
				customersScanned: device.customers.length,
				newHits: 0,
				clearedHits: 0,
			};
		}),
	},
};

vi.mock("../lib/workstation", () => ({
	workstation: vi.fn(async () => handle),
	retainWorkstationRuntime: () => () => undefined,
}));
vi.mock("../lib/api", () => ({
	apiClient: {
		listCustomers: vi.fn(async () => device.customers),
		listReviewMatches: vi.fn(async () => {
			await device.reading;
			return device.matches;
		}),
		onboardCustomer: vi.fn(async () => {
			device.customers = [customer("NEW-1", null)];
			await device.firstCheck;
			await check();
			return {
				...device.customers[0],
				match_entity_ids: device.matches.map(({ match_id }) => match_id),
			};
		}),
	},
}));

import { CustomersPage } from "./CustomersPage";

function customer(
	reference: string,
	checkedAgainst: typeof TODAY | null,
): CustomerResponse {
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
		screened_at: "2027-01-01T10:00:00Z",
		screened_list_version: checkedAgainst && stampOf(checkedAgainst),
		matches_left_out: 0,
		created_at: "2027-01-01T10:00:00Z",
		updated_at: "2027-01-01T10:00:00Z",
	};
}

function matchesOf(
	reference: string,
	howMany: number,
	resolution_status: ReviewMatch["resolution_status"] = "PENDING",
): ReviewMatch[] {
	return Array.from({ length: howMany }, (_, index) => ({
		match_id: `${reference}-${index}`,
		tier: "POSSIBLE",
		match_score: 0.6,
		match_type: "WHITELIST_VS_BLACKLIST",
		resolution_status,
		reviewer_id: null,
		review_notes: null,
		detected_at: "2027-01-01T10:00:00Z",
		customer_id: reference,
		customer_reference: reference,
		customer_name: "Quillon Obbledorf",
		sanctioned_name: `Quillon Obbledorf ${index}`,
		source_list: "OFAC_SDN",
		review_state: "CURRENT",
		named_as: null,
	}));
}

/** Something that stays under way until the test lets it end. */
function underWay() {
	let end!: () => void;
	const done = new Promise<void>((resolve) => {
		end = resolve;
	});
	return { done, end };
}

const row = (reference: string) =>
	screen
		.getByRole("cell", { name: `Quillon Obbledorf ${reference}` })
		.closest("tr") as HTMLElement;

const checkButton = () => screen.queryByRole("button", { name: /^Check \d/ });

/** Fill in the form of a page without customers, and press Enter. */
async function addCustomer(reference: string): Promise<void> {
	await screen.findByText(/No customers onboarded yet/);
	fireEvent.change(screen.getByLabelText(/customer reference/i), {
		target: { value: reference },
	});
	fireEvent.change(screen.getByLabelText(/^name/i), {
		target: { value: "Quillon Obbledorf" },
	});
	fireEvent.submit(screen.getByRole("form", { name: /onboard/i }));
}

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	vi.setSystemTime(new Date("2027-01-01T18:00:00Z"));
	Object.assign(device, {
		published: TODAY,
		loaded: TODAY,
		customers: [customer("C-1", YESTERDAY)],
		matches: [],
		finds: [],
		leftOut: 0,
		reading: Promise.resolve(),
		firstCheck: Promise.resolve(),
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.clearAllMocks();
});

describe("CustomersPage — while customers are being checked", () => {
	beforeEach(() => {
		device.customers = [
			customer("C-1", YESTERDAY),
			customer("C-2", YESTERDAY),
			customer("C-3", TODAY),
		];
	});

	it("says how many, and does not ask for the check that is running", async () => {
		render(<CustomersPage />);
		expect(
			await screen.findByRole("button", { name: "Check 2 customers now" }),
		).toBeInTheDocument();
		const automatic = underWay();
		await act(async () => void whileChecking(() => automatic.done));

		expect(screen.getByText("Checking 2 customers…")).toBeInTheDocument();
		expect(checkButton()).toBeNull();
		expect(row("C-1")).toHaveTextContent("Checking");
		expect(row("C-1")).not.toHaveTextContent("Check again");
		expect(row("C-3")).toHaveTextContent("✓ No matches");

		await act(async () => automatic.end());
		expect(checkButton()).toBeEnabled();
	});

	it("asks for nothing between loading the lists and the check that follows", async () => {
		const reading = underWay();
		handle.store.getSetting
			.mockResolvedValueOnce("Avery Analyst")
			.mockImplementationOnce(async () => {
				await reading.done;
				return "Avery Analyst";
			});
		renderWithGate();
		expect(
			await screen.findByText("Checking 2 customers…"),
		).toBeInTheDocument();
		expect(handle.rescan.syncWatchlist).not.toHaveBeenCalled();
		expect(checkButton()).toBeNull();
		await act(async () => reading.end());
		expect(await screen.findAllByText("No matches")).toHaveLength(3);
	});

	it("says the same while the check runs that somebody asked for", async () => {
		const asked = underWay();
		handle.rescan.screenCustomer.mockImplementation(async () => {
			await asked.done;
			return check();
		});
		render(<CustomersPage />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Check 2 customers now" }),
		);
		expect(
			await screen.findByText("Checking 2 customers…"),
		).toBeInTheDocument();
		expect(checkButton()).toBeNull();

		await act(async () => asked.end());
		expect(await screen.findAllByText("No matches")).toHaveLength(3);
		expect(screen.queryByText(/^Checking/)).toBeNull();
	});

	it("counts a customer who was just added among them", async () => {
		device.customers = [];
		const firstCheck = underWay();
		device.firstCheck = firstCheck.done;
		render(<CustomersPage />);
		await addCustomer("NEW-1");
		// Another check ends meanwhile, so the table is read again.
		await act(async () => void checkForAllPages(async () => undefined));

		expect(row("NEW-1")).toHaveTextContent("Checking");
		expect(checkButton()).toBeNull();

		await act(async () => firstCheck.end());
		expect(row("NEW-1")).toHaveTextContent("✓ No matches");
	});
});

function renderWithGate(): void {
	render(
		<MemoryRouter>
			<WorkstationGate>
				<CustomersPage />
			</WorkstationGate>
		</MemoryRouter>,
	);
}

describe("CustomersPage — right after a check", () => {
	it("never shows a listed customer as clear while the matches are still being read", async () => {
		render(<CustomersPage />);
		expect(await screen.findByText("Check again")).toBeInTheDocument();
		const reading = underWay();
		device.reading = reading.done;
		device.finds = matchesOf("C-1", 2);
		await act(async () => void runWatchlistSync(handle as never));

		// The customers are on the page's side by now, their matches are not.
		expect(row("C-1")).not.toHaveTextContent("No matches");
		await act(async () => reading.end());
		expect(row("C-1")).toHaveTextContent("2 to review");
	});

	it("shows what a newer list changed, in a page that was open all the time", async () => {
		Object.assign(device, {
			published: YESTERDAY,
			loaded: YESTERDAY,
		});
		renderWithGate();
		expect(await screen.findByText("No matches")).toBeInTheDocument();

		device.published = TODAY;
		device.finds = matchesOf("C-1", 1);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(WATCHLIST_POLL_INTERVAL_MS);
		});
		expect(await screen.findByText("1 to review")).toBeInTheDocument();
		expect(
			screen.getByText(/Lists updated: 1 January 2027/),
		).toBeInTheDocument();
	});
});

describe("CustomersPage — more matches than a check can show", () => {
	beforeEach(() => {
		device.customers = [
			{ ...customer("C-1", TODAY), matches_left_out: 25 } as CustomerResponse,
		];
	});

	it("asks for the next ones once those on record are decided", async () => {
		device.matches = matchesOf("C-1", 20, "FALSE_POSITIVE");
		device.finds = [...device.matches, ...matchesOf("C-1", 20)];
		device.leftOut = 5;
		render(<CustomersPage />);
		expect(await screen.findByText("25 more to check")).toBeInTheDocument();
		expect(row("C-1").querySelector(".badge-success")).toBeNull();

		fireEvent.click(
			screen.getByRole("button", { name: "Check 1 customer now" }),
		);
		expect(
			await screen.findByText("20 to review, then 5 more"),
		).toBeInTheDocument();
		expect(handle.rescan.screenCustomer).toHaveBeenCalledWith("C-1");
		expect(checkButton()).toBeNull();
	});

	it("counts them all in the message after adding somebody", async () => {
		device.customers = [];
		device.finds = matchesOf("NEW-1", 20);
		device.leftOut = 25;
		render(<CustomersPage />);
		await addCustomer("NEW-1");
		expect(
			await screen.findByText(/potential sanctions match \(45\)/),
		).toBeInTheDocument();
	});
});

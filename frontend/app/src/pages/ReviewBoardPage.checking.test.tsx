// The Review page lists what the checks found, so it may not rest on old ones:
// when somebody is due it starts the check itself. And its numbers count every
// match, also those the table has no room for.

import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
	CustomerResponse,
	ReviewMatch,
	ReviewMatchListParams,
} from "../lib/api";
import { apiClient } from "../lib/api";
import { publishedLists, stampOf } from "../test/lists";
import { ReviewBoardPage } from "./ReviewBoardPage";

const TODAY = publishedLists("2027-01-01");
const NOW = stampOf(TODAY);
/** What the version before this one leaves behind: no proof by today's rule. */
const OLDER_APP = null;
const ROWS_SHOWN = 100;

const device = {
	customers: [] as CustomerResponse[],
	matches: [] as ReviewMatch[],
	finds: [] as ReviewMatch[],
	engineStarted: false,
	checking: Promise.resolve(),
};

const handle = {
	store: { getSetting: async () => "recorded by an older version" },
	publishedLists: async () => TODAY,
	versionInUse: async () => NOW,
	watchlistVersion: () => (device.engineStarted ? NOW : null),
	engineBoot: vi.fn(async () => {
		device.engineStarted = true;
	}),
	rescan: {
		syncWatchlist: vi.fn(async (version: string) => {
			await device.checking;
			device.matches = [...device.matches, ...device.finds];
			device.customers = device.customers.map((customer) => ({
				...customer,
				screened_list_version: version,
			}));
			return {
				changed: true,
				newRule: true,
				version,
				customersScanned: device.customers.length,
				newHits: device.finds.length,
				clearedHits: 0,
			};
		}),
	},
};

vi.mock("../lib/workstation", () => ({ workstation: async () => handle }));
vi.mock("../lib/api", () => {
	const fits = (params: ReviewMatchListParams = {}) =>
		device.matches.filter(
			(match) =>
				(params.tier === undefined || match.tier === params.tier) &&
				(params.resolution_status === undefined ||
					match.resolution_status === params.resolution_status) &&
				(params.needsReview !== true || match.resolution_status === "PENDING"),
		);
	return {
		apiClient: {
			listCustomers: vi.fn(async () => device.customers),
			listSars: vi.fn(async () => []),
			listReviewMatches: vi.fn(async (params) =>
				fits(params).slice(0, ROWS_SHOWN),
			),
			countReviewMatches: vi.fn(async (params) => fits(params).length),
			resolveReviewMatch: vi.fn(async (id, resolution_status) => {
				device.matches = device.matches.map((match) =>
					match.match_id === id ? { ...match, resolution_status } : match,
				);
				return device.matches.find(({ match_id }) => match_id === id);
			}),
		},
	};
});

function customer(
	reference: string,
	screened_list_version: string | null,
	matches_left_out = 0,
): CustomerResponse {
	return {
		customer_id: reference,
		customer_reference: reference,
		screened_list_version,
		matches_left_out,
	} as CustomerResponse;
}

function match(
	reference: string,
	overrides: Partial<ReviewMatch> = {},
): ReviewMatch {
	return {
		match_id: reference,
		tier: "POSSIBLE",
		match_score: 0.6,
		match_type: "WHITELIST_VS_BLACKLIST",
		resolution_status: "PENDING",
		reviewer_id: null,
		review_notes: null,
		detected_at: "2027-01-01T10:00:00Z",
		customer_id: reference,
		customer_reference: reference,
		customer_name: "Ivan Fakovich",
		sanctioned_name: "FAKOVICH, Ivan Petrovich",
		source_list: "OFAC_SDN",
		review_state: "CURRENT",
		named_as: null,
		...overrides,
	};
}

function openReview(): void {
	render(
		<MemoryRouter>
			<ReviewBoardPage />
		</MemoryRouter>,
	);
}

const tab = (name: RegExp) => screen.getByRole("tab", { name });

beforeEach(() => {
	vi.clearAllMocks();
	Object.assign(device, {
		customers: [customer("C-1", OLDER_APP), customer("C-2", NOW)],
		matches: [match("C-2")],
		finds: [],
		engineStarted: false,
		checking: Promise.resolve(),
	});
});

describe("ReviewBoardPage — when a customer is due for a check", () => {
	it("starts it, says so, and shows what it found", async () => {
		let end!: () => void;
		device.checking = new Promise((resolve) => {
			end = resolve;
		});
		device.finds = [match("C-1")];
		openReview();
		expect(await screen.findByText("Checking 1 customer…")).toBeInTheDocument();
		expect(screen.getByText("C-2")).toBeInTheDocument();
		expect(screen.queryByText("C-1")).toBeNull();
		expect(screen.queryByText(/No full check/)).toBeNull();
		expect(tab(/Needs review/)).toHaveTextContent("1");

		await act(async () => end());
		expect(await screen.findByText("C-1")).toBeInTheDocument();
		expect(tab(/Needs review/)).toHaveTextContent("2");
		expect(screen.queryByText(/^Checking/)).toBeNull();
		expect(
			screen.getByText(/^We now compare names more carefully\. We checked 2/),
		).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Go to Review" })).toBeNull();
	});

	it("never starts the engine when nobody is", async () => {
		device.customers = [customer("C-2", NOW)];
		openReview();
		await screen.findByText("C-2");
		await waitFor(() => expect(tab(/All matches/)).toHaveTextContent("1"));
		expect(handle.engineBoot).not.toHaveBeenCalled();
	});
});

describe("ReviewBoardPage — numbers", () => {
	beforeEach(() => {
		device.customers = [customer("C-1", NOW)];
		device.matches = Array.from({ length: 250 }, (_, index) =>
			match(`M-${index}`, { tier: index < 120 ? "STRONG" : "POSSIBLE" }),
		);
	});

	it("count every match, and say when the table shows only the first ones", async () => {
		openReview();
		expect(
			await screen.findByRole("heading", { name: "Matches (250)" }),
		).toBeInTheDocument();
		expect(
			screen.getByText("Only the first 100 are shown here."),
		).toBeInTheDocument();
		expect(tab(/All matches/)).toHaveTextContent("250");
		expect(tab(/Needs review/)).toHaveTextContent("250");
		expect(tab(/Strong matches/)).toHaveTextContent("120");
	});

	it("follow every decision", async () => {
		openReview();
		const row = (await screen.findByText("M-0")).closest("tr") as HTMLElement;
		fireEvent.click(within(row).getByRole("button", { name: "Save decision" }));
		await waitFor(() => expect(tab(/Needs review/)).toHaveTextContent("249"));
		expect(tab(/All matches/)).toHaveTextContent("250");
	});

	it("do not hide that a check found more than it could show", async () => {
		device.customers = [customer("C-1", NOW, 25), customer("C-2", NOW)];
		openReview();
		const note = await waitFor(() => {
			const box = document.querySelector<HTMLElement>(".coverage-note");
			expect(box).not.toBeNull();
			return box as HTMLElement;
		});
		expect(note).toHaveTextContent("Not all matches are shown");
		expect(note).toHaveTextContent(
			"1 customer has more possible matches than we show at once. Decide on these, then check again to see the next ones.",
		);
		expect(note).not.toHaveTextContent("No full check");
	});
});

describe("ReviewBoardPage — a listed name with every word of the customer's", () => {
	const NAMED = {
		sanctioned_name: "VYMYSHLENNY, Vanya",
		named_as: "FAKOVICH, Ivan Petrovich",
	};
	const row = async () =>
		(await screen.findByText("C-1")).closest("tr") as HTMLElement;

	beforeEach(() => {
		device.customers = [customer("C-1", NOW)];
		device.matches = [
			match("C-1", {
				...NAMED,
				explanation: "Low confidence match (score: 0.492)",
				reasons: [],
			}),
		];
	});

	it("says so, and never calls it a weak match", async () => {
		openReview();
		expect(await row()).toHaveTextContent(
			"Has every word you typed: FAKOVICH, Ivan Petrovich",
		);
		fireEvent.click(
			within(await row()).getByRole("button", { name: /History/ }),
		);
		expect(await screen.findByText("Audit trail")).toBeInTheDocument();
		expect(screen.queryByText(/Weak match/)).toBeNull();
	});

	it("does not say the same name twice", async () => {
		const listed = "Ivan Petrovich Fakovich";
		device.matches = [
			match("C-1", { sanctioned_name: listed, named_as: listed }),
		];
		openReview();
		expect(await row()).toHaveTextContent("Has every word you typed.");
		expect(within(await row()).getAllByText(listed)).toHaveLength(1);
	});

	it("is decided by a person: nothing is chosen beforehand", async () => {
		openReview();
		const choice = within(await row()).getByRole("combobox");
		const resolve = within(await row()).getByRole("button", {
			name: "Save decision",
		});
		expect(choice).toHaveDisplayValue("Choose a decision");
		expect(resolve).toBeDisabled();

		fireEvent.change(choice, { target: { value: "TRUE_POSITIVE" } });
		fireEvent.click(resolve);
		await waitFor(() =>
			expect(apiClient.resolveReviewMatch).toHaveBeenCalledWith(
				"C-1",
				"TRUE_POSITIVE",
				{},
			),
		);
	});
});

// The review board lists matches, so a customer without one is simply not on
// it. An empty board must never pass for "nobody is on any list" when some
// customers were checked against a few lists only, or against old ones.

import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerResponse, ReviewMatch } from "../lib/api";
import { apiClient } from "../lib/api";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import { ReviewBoardPage } from "./ReviewBoardPage";

const TODAY = "2027-01-01";
const US_ONLY = stampOf([publishedList("OFAC_SDN", TODAY)]);
const ALL = stampOf(publishedLists(TODAY));

const publishedListsNow = vi.fn();
/** The lists this device checks against. */
let inUse = ALL;
vi.mock("../lib/workstation", () => ({
	workstation: vi.fn(async () => ({
		publishedLists: publishedListsNow,
		versionInUse: async (published: unknown) =>
			published === null ? null : inUse,
		engineBoot: async () => {
			throw new Error("the engine cannot start here");
		},
	})),
}));
vi.mock("../lib/api", () => ({
	apiClient: {
		listReviewMatches: vi.fn(),
		listCustomers: vi.fn(),
		listSars: vi.fn(async () => []),
		createSar: vi.fn(async (report) => ({
			...report,
			sar_id: "sar-1",
			filing_reference: "SAR-1",
		})),
	},
}));
const mockClient = vi.mocked(apiClient);

function checkedAgainst(
	stamps: ReadonlyArray<string | null>,
): CustomerResponse[] {
	return stamps.map(
		(screened_list_version, index) =>
			({
				customer_id: `cust-${index + 1}`,
				customer_reference: `REF-${index + 1}`,
				screened_at: "2027-01-01T10:00:00.000Z",
				screened_list_version,
			}) as CustomerResponse,
	);
}

/** An open match of customer `number` in {@link checkedAgainst}, on the US list. */
function match(
	number: string,
	overrides: Partial<ReviewMatch> = {},
): ReviewMatch {
	return {
		match_id: `m-${number}`,
		tier: "STRONG",
		match_score: 0.95,
		match_type: "NAME",
		resolution_status: "PENDING",
		reviewer_id: null,
		review_notes: null,
		detected_at: "2027-01-01T10:00:00Z",
		customer_id: `cust-${number}`,
		customer_reference: `REF-${number}`,
		customer_name: "Ivan Fakovich",
		sanctioned_name: "Ivan Fakovich",
		source_list: "OFAC_SDN",
		review_state: "CURRENT",
		named_as: null,
		...overrides,
	};
}

beforeEach(() => {
	inUse = ALL;
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T18:00:00Z") });
	publishedListsNow.mockResolvedValue(publishedLists(TODAY));
	mockClient.listReviewMatches.mockResolvedValue([]);
});
afterEach(() => {
	vi.useRealTimers();
	vi.clearAllMocks();
});

async function openBoard(): Promise<void> {
	render(
		<MemoryRouter>
			<ReviewBoardPage />
		</MemoryRouter>,
	);
	await screen.findByText("No matches for the current filters.");
}

const note = () => document.querySelector<HTMLElement>(".coverage-note");

describe("ReviewBoardPage — what an empty board is worth", () => {
	it("says how many customers had no full check, why, and where to fix it", async () => {
		inUse = US_ONLY;
		mockClient.listCustomers.mockResolvedValue(
			checkedAgainst([US_ONLY, US_ONLY]),
		);
		await openBoard();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(note()).toHaveTextContent("Not a full check");
		expect(note()).toHaveTextContent(
			"No full check for 2 of 2 customers, so a match may be missing here.",
		);
		expect(note()).toHaveTextContent(
			"The UN, EU and UK lists were not searched.",
		);
		expect(
			screen.getByRole("link", { name: "See your customers" }),
		).toHaveAttribute("href", "/customers");
	});

	it("says so when the lists themselves are old", async () => {
		const old = publishedLists("2026-06-19");
		inUse = stampOf(old);
		publishedListsNow.mockResolvedValue(old);
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([inUse]));
		await openBoard();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(note()).toHaveTextContent("from 19 June 2026");
	});

	it("when the check cannot run, says who still needs it, and gives each reason once", async () => {
		mockClient.listCustomers.mockResolvedValue(
			checkedAgainst([US_ONLY, US_ONLY, null, ALL]),
		);
		await openBoard();
		expect(
			await screen.findByRole("button", { name: "Retry" }),
		).toBeInTheDocument();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(note()).toHaveTextContent("No full check for 3 of 4 customers");
		expect(note()?.textContent?.match(/Last checked against/g)).toHaveLength(1);
		expect(note()).toHaveTextContent(
			"Last checked against US (1 January 2027), not yet against the lists used now.",
		);
		expect(note()).toHaveTextContent(
			"Not checked yet the way we compare names now.",
		);
	});

	it("says nothing when every customer was checked against every list", async () => {
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([ALL, ALL]));
		await openBoard();
		await waitFor(() => expect(publishedListsNow).toHaveBeenCalled());
		expect(note()).toBeNull();
	});

	it("speaks up in an open page once the lists of the last check are old", async () => {
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([ALL]));
		await openBoard();
		await waitFor(() => expect(publishedListsNow).toHaveBeenCalled());
		expect(note()).toBeNull();
		vi.setSystemTime(new Date("2027-01-04T18:00:00Z"));
		act(() => {
			document.dispatchEvent(new Event("visibilitychange"));
		});
		expect(note()).toHaveTextContent("from 1 January 2027 (3 days old)");
	});

	it("does not vouch for a check when it cannot see which lists there are", async () => {
		publishedListsNow.mockRejectedValue(new Error("offline"));
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([ALL]));
		await openBoard();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(note()).toHaveTextContent(
			"We could not see whether there are more lists.",
		);
	});
});

describe("ReviewBoardPage — a match the last check did not find itself", () => {
	const row = async (reference: string) =>
		(await screen.findByText(reference)).closest("tr") as HTMLElement;
	const LEFT_OUT = "Found on the EU list, which the last check did not search.";
	const GONE = "Not in the results of the last check.";

	beforeEach(() => {
		inUse = US_ONLY;
		mockClient.listCustomers.mockResolvedValue(
			checkedAgainst([US_ONLY, US_ONLY, US_ONLY]),
		);
		mockClient.listReviewMatches.mockResolvedValue([
			match("1", { source_list: "EU_CONSOLIDATED" }),
			match("2"),
			match("3", {
				resolution_status: "TRUE_POSITIVE",
				review_state: "NOT_FOUND",
			}),
		]);
		render(
			<MemoryRouter>
				<ReviewBoardPage />
			</MemoryRouter>,
		);
	});

	it("says why on its row, and nothing on the others", async () => {
		await waitFor(async () =>
			expect(await row("REF-1")).toHaveTextContent(LEFT_OUT),
		);
		expect(await row("REF-2")).not.toHaveTextContent(/last check/);
		expect(await row("REF-3")).toHaveTextContent(GONE);
	});

	it("counts like any other", async () => {
		await row("REF-1");
		expect(screen.getByRole("tab", { name: /Needs review/ })).toHaveTextContent(
			"2",
		);
		expect(
			screen.getByRole("tab", { name: /Confirmed matches/ }),
		).toHaveTextContent("1");
	});
});

describe("ReviewBoardPage — a report about a match", () => {
	beforeEach(() => {
		inUse = US_ONLY;
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([US_ONLY]));
		mockClient.listReviewMatches.mockResolvedValue([match("1")]);
	});

	async function openReport(): Promise<HTMLElement> {
		render(
			<MemoryRouter>
				<ReviewBoardPage />
			</MemoryRouter>,
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "File SAR for REF-1" }),
		);
		return screen.getByLabelText("Suspicious activity narrative");
	}

	it("keeps what the officer typed when the lists arrive late", async () => {
		let arrive: (lists: unknown) => void = () => {};
		publishedListsNow.mockReturnValue(
			new Promise((resolve) => {
				arrive = resolve;
			}),
		);
		const narrative = await openReport();
		fireEvent.change(narrative, { target: { value: "Typed by the officer." } });
		arrive(publishedLists(TODAY));
		await waitFor(() => expect(note()).not.toBeNull());
		expect(narrative).toHaveValue("Typed by the officer.");
	});

	it("takes along which lists the customer was checked against", async () => {
		const narrative = await openReport();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(narrative).toHaveTextContent(
			"Lists searched in the last check: US (1 January 2027). Lists not searched: UN, EU and UK.",
		);
		fireEvent.change(screen.getByLabelText("Institution name"), {
			target: { value: "Corner Shop Ltd" },
		});
		fireEvent.change(screen.getByLabelText("Compliance officer"), {
			target: { value: "Avery Analyst" },
		});
		fireEvent.change(screen.getByLabelText("Compliance contact email"), {
			target: { value: "avery@corner.example" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
		await waitFor(() =>
			expect(mockClient.createSar).toHaveBeenCalledWith(
				expect.objectContaining({
					last_check: {
						screened_at: "2027-01-01T10:00:00.000Z",
						lists_searched: "US (1 January 2027)",
						lists_not_searched: "UN, EU and UK",
					},
				}),
			),
		);
	});
});

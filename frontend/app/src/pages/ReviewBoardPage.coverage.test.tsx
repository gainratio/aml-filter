// The review board lists matches, so a customer without one is simply not on
// it. An empty board must never pass for "nobody is on any list" when some
// customers were checked against a few lists only, or against old ones.

import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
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
		countReviewMatches: vi.fn(async () => 0),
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

beforeEach(() => {
	inUse = ALL;
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T18:00:00Z") });
	publishedListsNow.mockResolvedValue(publishedLists(TODAY));
	mockClient.listReviewMatches.mockResolvedValue([]);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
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
const FULL_CHECK =
	"Your customers are checked against the US, UN, EU and UK lists. Lists updated: 1 January 2027";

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

	it("names the lists and their dates when every customer was checked against all of them", async () => {
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([ALL, ALL]));
		await openBoard();
		expect(await screen.findByText(FULL_CHECK)).toBeVisible();
		expect(
			screen.getByText(/OFAC's smaller lists are not included/),
		).toBeVisible();
		expect(note()).toBeNull();
	});

	it("names them too when there are more matches than it shows", async () => {
		const [customer] = checkedAgainst([ALL]);
		mockClient.listCustomers.mockResolvedValue([
			{ ...customer, matches_left_out: 25 } as CustomerResponse,
		]);
		await openBoard();
		expect(await screen.findByText(FULL_CHECK)).toBeVisible();
		expect(note()).toHaveTextContent("Not all matches are shown");
	});

	it("claims no check when there are no customers, or one still waits for it", async () => {
		mockClient.listCustomers.mockResolvedValue([]);
		await openBoard();
		await waitFor(() => expect(publishedListsNow).toHaveBeenCalled());
		expect(screen.queryByText(FULL_CHECK)).toBeNull();
		cleanup();
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([ALL, null]));
		await openBoard();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(screen.queryByText(FULL_CHECK)).toBeNull();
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

describe("ReviewBoardPage — a report about a match", () => {
	beforeEach(() => {
		inUse = US_ONLY;
		mockClient.listCustomers.mockResolvedValue(checkedAgainst([US_ONLY]));
		mockClient.listReviewMatches.mockResolvedValue([
			{
				match_id: "m-1",
				tier: "STRONG",
				match_score: 0.952,
				match_type: "NAME",
				resolution_status: "PENDING",
				reviewer_id: null,
				review_notes: null,
				detected_at: "2027-01-01T10:00:00Z",
				customer_id: "cust-1",
				customer_reference: "REF-1",
				customer_name: "Ivan Fakovich",
				sanctioned_name: "Ivan Fakovich",
				source_list: "OFAC_SDN",
				ofac_entity_id: "OFAC_SDN:0001",
				review_state: "CURRENT",
				named_as: null,
			} satisfies ReviewMatch,
		]);
	});

	async function openReport(): Promise<HTMLElement> {
		render(
			<MemoryRouter>
				<ReviewBoardPage />
			</MemoryRouter>,
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Write SAR for REF-1" }),
		);
		return screen.getByLabelText("Your report");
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

	it("suggests only what the app knows, and leaves the judgement to the person", async () => {
		const narrative = await openReport();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(narrative).toHaveValue(
			[
				"Who: customer Ivan Fakovich, reference REF-1.",
				"What: a possible match with “Ivan Fakovich” on a sanctions list (US OFAC). ID on the list: OFAC_SDN:0001. Score: 95%.",
				"When: the match was found on 1 January 2027. Lists searched in the last check: US (1 January 2027). Lists not searched: UN, EU and UK.",
				"Where: [Say where this happened.]",
				"Why: [Say what makes you suspicious.]",
			].join("\n"),
		);
	});

	it("shows the score as a whole percent and saves the exact number", async () => {
		await openReport();
		const row = screen.getByRole("row", { name: /REF-1/, hidden: true });
		expect(row).toHaveTextContent(/95%/);
		const form = screen.getByRole("dialog");
		expect(within(form).getByText("95%")).toBeInTheDocument();
		fireEvent.change(within(form).getByLabelText(/person responsible/i), {
			target: { value: "Sam Example" },
		});
		fireEvent.click(
			within(form).getByRole("button", { name: "Save final report" }),
		);
		await waitFor(() =>
			expect(mockClient.createSar).toHaveBeenCalledWith(
				expect.objectContaining({ match_score: 0.952 }),
			),
		);
	});

	it("starts with the day it is for the person, not the day in London", async () => {
		vi.stubEnv("TZ", "America/Los_Angeles");
		vi.setSystemTime(new Date("2027-01-02T03:25:00Z"));
		await openReport();
		expect(screen.getByLabelText(/^Date of the activity/)).toHaveValue(
			"2027-01-01",
		);
	});

	it("takes along which lists the customer was checked against", async () => {
		const narrative = await openReport();
		await waitFor(() => expect(note()).not.toBeNull());
		expect(narrative).toHaveTextContent(
			"Lists searched in the last check: US (1 January 2027). Lists not searched: UN, EU and UK.",
		);
		fireEvent.change(screen.getByLabelText("Person responsible"), {
			target: { value: "Avery Analyst" },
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

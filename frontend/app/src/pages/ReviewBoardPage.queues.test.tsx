import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MatchEvent, ReviewMatch } from "../lib/api";
import { apiClient } from "../lib/api";
import { ReviewBoardPage } from "./ReviewBoardPage";

/** Working through a long list of matches: nobody is left out, nothing is lost. */

vi.mock("../lib/api", () => ({
	apiClient: {
		listCustomers: vi.fn(async () => []),
		listReviewMatches: vi.fn(),
		resolveReviewMatch: vi.fn(),
		getMatchEvents: vi.fn(),
		listSars: vi.fn(async () => []),
	},
}));
vi.mock("../lib/workstation", () => ({
	workstation: vi.fn(async () => ({
		publishedLists: async () => [],
		versionInUse: async () => "",
	})),
}));

// A page of 50 rows takes the test browser seconds on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const mockClient = vi.mocked(apiClient);

function makeMatch(
	reference: string,
	overrides: Partial<ReviewMatch> = {},
): ReviewMatch {
	return {
		match_id: `match-${reference}`,
		tier: "POSSIBLE",
		match_score: 0.7,
		match_type: "NAME",
		resolution_status: "PENDING",
		reviewer_id: null,
		review_notes: null,
		detected_at: "2026-06-06T10:00:00Z",
		customer_id: `customer-${reference}`,
		customer_reference: reference,
		customer_name: "Jon Q. Fakename",
		sanctioned_name: "John Fakename",
		source_list: "OFAC_SDN",
		review_state: "CURRENT",
		named_as: null,
		...overrides,
	};
}

/** REF-001, REF-002, … each with one open match. */
function openMatches(count: number): ReviewMatch[] {
	return Array.from({ length: count }, (_, index) =>
		makeMatch(`REF-${String(index + 1).padStart(3, "0")}`),
	);
}

async function openBoard(matches: ReviewMatch[]): Promise<void> {
	mockClient.listReviewMatches.mockResolvedValue(matches);
	render(
		<MemoryRouter>
			<ReviewBoardPage />
		</MemoryRouter>,
	);
	await screen.findByRole("table");
}

/** The customers on the screen, from top to bottom. */
function references(): string[] {
	return screen
		.getAllByText(/./, { selector: "tbody strong" })
		.map((reference) => reference.textContent ?? "");
}

function row(reference: string): HTMLElement {
	const found = screen.getByText(reference, { selector: "strong" });
	const line = found.closest("tr");
	if (line === null) throw new Error(`no row for ${reference}`);
	return line;
}

function tab(name: string): HTMLElement {
	return screen.getByRole("tab", { name: new RegExp(`^${name}`) });
}

// Buttons are looked for where they belong: among those of 50 rows, the test
// browser needs seconds to find one.
function pageButton(name: "Next" | "Previous"): HTMLElement {
	const pager = within(screen.getByLabelText("Pages of matches"));
	return pager.getByRole("button", { name });
}

function turn(name: "Next" | "Previous"): void {
	fireEvent.click(pageButton(name));
}

function press(reference: string, name: string): void {
	fireEvent.click(within(row(reference)).getByRole("button", { name }));
}

/** Decide about a customer's match, as the store would answer. */
async function decide(
	reference: string,
	decision: "Confirmed match" | "Not a match",
): Promise<void> {
	mockClient.resolveReviewMatch.mockImplementation(
		async (matchId, resolution_status) => {
			const all = await mockClient.listReviewMatches();
			const match = all.find(({ match_id }) => match_id === matchId);
			if (match === undefined) throw new Error("not found");
			return { ...match, resolution_status, reviewer_id: "alice" };
		},
	);
	fireEvent.change(screen.getByLabelText(`Disposition for ${reference}`), {
		target: {
			value: decision === "Not a match" ? "FALSE_POSITIVE" : "TRUE_POSITIVE",
		},
	});
	press(reference, "Resolve");
	await within(row(reference)).findByText(decision, { selector: ".badge" });
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("a long list of matches", () => {
	it("is shown 50 at a time, to the last one, and the counters count all of it", async () => {
		await openBoard(openMatches(120));

		expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
			"Matches (120)",
		);
		expect(tab("Needs review")).toHaveTextContent("120");
		const seen = references();
		expect(seen).toHaveLength(50);
		turn("Next");
		seen.push(...references());
		turn("Next");
		seen.push(...references());
		expect(screen.getByText("101 to 120 of 120")).toBeInTheDocument();
		expect(pageButton("Next")).toBeDisabled();
		expect(new Set(seen).size).toBe(120);
	});

	it("starts at the top of a page, and goes back too", async () => {
		await openBoard(openMatches(60));
		expect(pageButton("Previous")).toBeDisabled();

		turn("Next");
		expect(references()[0]).toBe("REF-051");
		expect(screen.getByRole("heading", { level: 2 })).toHaveFocus();

		turn("Previous");
		expect(references()[0]).toBe("REF-001");
	});

	it("needs no pages when it fits on one", async () => {
		await openBoard(openMatches(50));
		expect(references()).toHaveLength(50);
		expect(screen.queryByLabelText("Pages of matches")).toBeNull();
	});
});

describe("deciding while working through the open matches", () => {
	it("leaves the row where it is, so the next page skips nobody", async () => {
		await openBoard(openMatches(120));
		fireEvent.click(tab("Needs review"));
		await decide("REF-001", "Not a match");
		await decide("REF-002", "Confirmed match");

		expect(references().slice(0, 3)).toEqual(["REF-001", "REF-002", "REF-003"]);
		expect(tab("Needs review")).toHaveTextContent("118");
		expect(tab("Confirmed matches")).toHaveTextContent("1");
		turn("Next");
		expect(references()[0]).toBe("REF-051");
	});

	it("tidies the decided rows away when a tab is chosen", async () => {
		await openBoard(openMatches(3));
		fireEvent.click(tab("Needs review"));
		await decide("REF-001", "Not a match");

		fireEvent.click(tab("Needs review"));

		expect(references()).toEqual(["REF-002", "REF-003"]);
	});

	it("starts a newly chosen tab on its first page", async () => {
		await openBoard(openMatches(120));
		turn("Next");
		fireEvent.click(tab("Needs review"));
		expect(references()[0]).toBe("REF-001");
	});
});

describe("tabs and filters", () => {
	const mixed = [
		makeMatch("OPEN", { tier: "STRONG" }),
		makeMatch("CONFIRMED", { resolution_status: "TRUE_POSITIVE" }),
		makeMatch("DISMISSED", { resolution_status: "FALSE_POSITIVE" }),
		makeMatch("CHANGED", {
			resolution_status: "FALSE_POSITIVE",
			review_state: "CHANGED",
			tier: "WEAK",
		}),
	];

	it.each([
		["All cases", ["OPEN", "CONFIRMED", "DISMISSED", "CHANGED"]],
		["Needs review", ["OPEN", "CHANGED"]],
		["Strong hits", ["OPEN"]],
		["Changed only", ["CHANGED"]],
		["Confirmed matches", ["CONFIRMED"]],
		["Cleared", ["DISMISSED", "CHANGED"]],
	])("%s holds its own matches and changes no counter", async (name, rows) => {
		await openBoard(mixed);
		const counters = () =>
			screen.getAllByRole("tab").map((each) => each.textContent);
		const before = counters();
		expect(before.slice(0, 5)).toEqual([
			"All cases4",
			"Needs review2",
			"Strong hits1",
			"Changed only",
			"Confirmed matches1",
		]);

		fireEvent.click(tab(name));

		expect(tab(name)).toHaveAttribute("aria-selected", "true");
		expect(references()).toEqual(rows);
		expect(counters()).toEqual(before);
	});

	it.each([
		["Filter by Tier", "WEAK", ["CHANGED"]],
		["Filter by Status", "FALSE_POSITIVE", ["DISMISSED", "CHANGED"]],
		["View", "NEEDS_REVIEW", ["OPEN", "CHANGED"]],
		["View", "CHANGED", ["CHANGED"]],
	])("%s shows only the matches it asks for", async (label, value, rows) => {
		await openBoard(mixed);
		fireEvent.change(screen.getByLabelText(label), { target: { value } });
		expect(references()).toEqual(rows);
	});

	it("says so when a tab holds nothing", async () => {
		await openBoard(openMatches(1));
		fireEvent.click(tab("Confirmed matches"));
		expect(
			screen.getByText("No matches for the current filters."),
		).toBeInTheDocument();
	});
});

describe("changing a decision", () => {
	const decided = makeMatch("REF-001", {
		resolution_status: "TRUE_POSITIVE",
		reviewer_id: "alice",
	});

	it("starts from the decision that stands, and keeps the new one", async () => {
		await openBoard([decided]);
		expect(screen.queryByLabelText("Disposition for REF-001")).toBeNull();

		press("REF-001", "Change the decision for REF-001");
		expect(screen.getByLabelText("Disposition for REF-001")).toHaveValue(
			"TRUE_POSITIVE",
		);
		await decide("REF-001", "Not a match");

		expect(screen.queryByLabelText("Disposition for REF-001")).toBeNull();
		expect(tab("Confirmed matches")).toHaveTextContent("0");
	});

	it("can be called off, and then nothing of it is left", async () => {
		await openBoard([decided]);
		press("REF-001", "Change the decision for REF-001");
		fireEvent.change(screen.getByLabelText("Disposition for REF-001"), {
			target: { value: "FALSE_POSITIVE" },
		});
		press("REF-001", "Cancel");
		expect(screen.queryByLabelText("Disposition for REF-001")).toBeNull();
		expect(mockClient.resolveReviewMatch).not.toHaveBeenCalled();

		press("REF-001", "Change the decision for REF-001");
		expect(screen.getByLabelText("Disposition for REF-001")).toHaveValue(
			"TRUE_POSITIVE",
		);
	});

	it("asks for a new note instead of repeating the old one", async () => {
		await openBoard(openMatches(1));
		fireEvent.change(screen.getByLabelText("Notes for REF-001"), {
			target: { value: "Different person" },
		});
		await decide("REF-001", "Not a match");

		press("REF-001", "Change the decision for REF-001");

		expect(screen.getByLabelText("Notes for REF-001")).toHaveValue("");
	});

	it("shows up in a history that was already open", async () => {
		const event = (overrides: Partial<MatchEvent>): MatchEvent => ({
			event_id: "event-1",
			match_id: "match-REF-001",
			customer_id: "customer-REF-001",
			ofac_entity_id: "OFAC_SDN:1",
			event_type: "DISPOSITIONED",
			from_status: "PENDING",
			to_status: "TRUE_POSITIVE",
			reviewer_id: "alice",
			notes: null,
			at: "2026-06-06T10:00:00Z",
			...overrides,
		});
		await openBoard([decided]);
		mockClient.getMatchEvents.mockResolvedValue([event({})]);
		press("REF-001", "History for REF-001");
		await screen.findByText(/Needs review → Confirmed match/);

		mockClient.getMatchEvents.mockResolvedValue([
			event({}),
			event({
				event_id: "event-2",
				from_status: "TRUE_POSITIVE",
				to_status: "FALSE_POSITIVE",
			}),
		]);
		press("REF-001", "Change the decision for REF-001");
		await decide("REF-001", "Not a match");

		expect(
			await screen.findByText(/Confirmed match → Not a match/),
		).toBeInTheDocument();
	});
});

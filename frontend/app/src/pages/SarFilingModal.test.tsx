// A report goes to an authority under somebody's name, so the app must never
// fill in a name, an address or an amount that nobody typed for this customer.

import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateSarPayload, ReviewMatch, SarRecord } from "../lib/api";
import { apiClient } from "../lib/api";
import { ReviewBoardPage } from "./ReviewBoardPage";

vi.mock("../lib/api", () => ({
	apiClient: {
		listCustomers: vi.fn(async () => []),
		listReviewMatches: vi.fn(),
		listSars: vi.fn(),
		createSar: vi.fn(),
		updateSar: vi.fn(),
	},
}));
vi.mock("../lib/workstation", () => ({
	workstation: vi.fn(async () => ({ publishedLists: async () => [] })),
}));
const client = vi.mocked(apiClient);

const match = (reference: string): ReviewMatch => ({
	match_id: `match-${reference}`,
	tier: "STRONG",
	match_score: 0.95,
	match_type: "NAME",
	resolution_status: "PENDING",
	reviewer_id: null,
	review_notes: null,
	detected_at: "2027-01-01T10:00:00Z",
	customer_id: `customer-${reference}`,
	customer_reference: reference,
	customer_name: "Ivan Fakovich",
	sanctioned_name: "Ivan Fakovich",
	source_list: "OFAC_SDN",
	review_state: "CURRENT",
	named_as: null,
});

const CORNER_SHOP = {
	institution_name: "Corner Shop Ltd",
	filing_officer: "Avery Analyst",
	contact_email: "avery@corner.example",
};
const OLD_SHOP = {
	institution_name: "Old Shop Ltd",
	filing_officer: "Old Officer",
	contact_email: "old@shop.example",
};

const reportFor = (
	reference: string,
	sender: Pick<CreateSarPayload, keyof typeof CORNER_SHOP>,
): SarRecord => ({
	...sender,
	sar_id: `sar-${reference}`,
	filing_reference: `SAR-${reference}`,
	status: "DRAFT",
	match_id: `match-${reference}`,
	customer_id: `customer-${reference}`,
	customer_reference: reference,
	subject_name: "Ivan Fakovich",
	sanctioned_name: "Ivan Fakovich",
	ofac_entity_id: "OFAC_SDN:0001",
	source_list: "OFAC_SDN",
	match_score: 0.95,
	activity_category: "SANCTIONS_HIT",
	suspicious_amount_usd: null,
	activity_start_date: null,
	narrative: "Made-up narrative for a test, long enough to be accepted.",
	created_at: "2027-01-01T10:00:00Z",
	updated_at: "2027-01-01T10:00:00Z",
	filed_at: null,
	exported_at: null,
});

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
	fireEvent.change(field(label), { target: { value } });
const save = () =>
	fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

async function openReport(reference: string): Promise<void> {
	fireEvent.click(
		await screen.findByRole("button", { name: `File SAR for ${reference}` }),
	);
}

function openBoard(reports: ReadonlyArray<SarRecord> = []): void {
	client.listSars.mockResolvedValue([...reports]);
	render(
		<MemoryRouter>
			<ReviewBoardPage />
		</MemoryRouter>,
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	client.listReviewMatches.mockResolvedValue([match("R-1"), match("R-2")]);
	client.createSar.mockImplementation(async (report) =>
		reportFor(report.customer_reference, report),
	);
});

describe("who prepares a report", () => {
	it("is asked, not filled in, and the report waits for the answer", async () => {
		openBoard();
		await openReport("R-1");
		expect(field("Institution name")).toHaveValue("");
		expect(field("Compliance officer")).toHaveValue("");
		expect(field("Compliance contact email")).toHaveValue("");
		save();
		expect(
			screen.getByText("Enter the filing institution name."),
		).toBeInTheDocument();
		expect(
			screen.getByText("Enter a valid compliance contact email."),
		).toBeInTheDocument();
		expect(client.createSar).not.toHaveBeenCalled();
	});

	it("is remembered from the latest report when the page is opened again", async () => {
		openBoard([reportFor("R-1", CORNER_SHOP), reportFor("R-0", OLD_SHOP)]);
		await openReport("R-2");
		expect(field("Institution name")).toHaveValue("Corner Shop Ltd");
		expect(field("Compliance officer")).toHaveValue("Avery Analyst");
		expect(field("Compliance contact email")).toHaveValue(
			"avery@corner.example",
		);
	});

	it("can be changed, and the change goes into the report", async () => {
		openBoard([reportFor("R-1", CORNER_SHOP)]);
		await openReport("R-2");
		type("Institution name", "Corner Shop Two Ltd");
		save();
		await waitFor(() =>
			expect(client.createSar).toHaveBeenCalledWith(
				expect.objectContaining({
					...CORNER_SHOP,
					institution_name: "Corner Shop Two Ltd",
				}),
			),
		);
	});

	it("is the person who decided the match, when there is one", async () => {
		client.listReviewMatches.mockResolvedValue([
			{ ...match("R-1"), reviewer_id: "Robin Reviewer" },
		]);
		openBoard([reportFor("R-0", CORNER_SHOP)]);
		await openReport("R-1");
		expect(field("Compliance officer")).toHaveValue("Robin Reviewer");
	});
});

describe("a report about the next customer", () => {
	it("takes nothing over from the one before", async () => {
		openBoard([reportFor("R-0", CORNER_SHOP)]);
		await openReport("R-1");
		type("Compliance officer", "Avery Analyst");
		type("Primary activity category", "EVASION_ATTEMPT");
		type("Estimated exposure (USD, optional)", "50000");
		type("Activity date (optional)", "2026-12-24");
		save();
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		await openReport("R-2");
		expect(field("Primary activity category")).toHaveValue("SANCTIONS_HIT");
		expect(field("Estimated exposure (USD, optional)")).toHaveValue("");
		expect(field("Activity date (optional)")).toHaveValue("");
	});
});

describe("a report from a version that filled in a business and an email itself", () => {
	const MADE_UP = {
		...CORNER_SHOP,
		institution_name: "GainRatio Compliance Ops",
	};
	const MADE_UP_EMAIL = {
		...CORNER_SHOP,
		contact_email: "compliance@institution.example",
	};

	it("does not pass them on to the next report", async () => {
		openBoard([reportFor("R-1", MADE_UP), reportFor("R-0", MADE_UP_EMAIL)]);
		await openReport("R-2");
		expect(field("Institution name")).toHaveValue("");
		expect(field("Compliance contact email")).toHaveValue("");
	});

	it.each([
		["business", MADE_UP],
		["email", MADE_UP_EMAIL],
	])("is not handed out with the made-up %s", async (_, sender) => {
		openBoard([reportFor("R-1", sender), reportFor("R-0", CORNER_SHOP)]);
		fireEvent.click(await screen.findByRole("tab", { name: /SAR filings/i }));
		const row = (reference: string) =>
			within(screen.getByText(`SAR-${reference}`).closest("tr") as HTMLElement);
		expect(row("R-1").getByText(/Write this report again/)).toBeInTheDocument();
		expect(row("R-1").queryByRole("button", { name: /Submit/ })).toBeNull();
		expect(row("R-1").queryByRole("button", { name: /Export/ })).toBeNull();
		expect(row("R-0").queryByText(/Write this report again/)).toBeNull();
		expect(
			row("R-0").getByRole("button", { name: /Submit/ }),
		).toBeInTheDocument();
		expect(
			row("R-0").getByRole("button", { name: /Export/ }),
		).toBeInTheDocument();
	});
});

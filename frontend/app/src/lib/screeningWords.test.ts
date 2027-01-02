import type { CatalogListInfo } from "@amlfilter/browser";
import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import type { ReviewMatch } from "./api";
import { screeningStateFor, screeningSummaries } from "./customerScreening";
import { screeningWords } from "./screeningWords";

// What a customer's row, and the spreadsheet made from it, say about the last
// check. Pinned on purpose: a shop owner reads these as the answer.
const t = i18n.getFixedT("en", "customers");
const NOW = new Date("2027-01-01T18:00:00Z");

const TODAY = "2027-01-01";
const LISTS = publishedLists(TODAY);
const US_ONLY = stampOf([publishedList("OFAC_SDN", TODAY)]);

type Decision = ReviewMatch["resolution_status"];

/** A match of this customer, found on the US list unless it says otherwise. */
function match(
	resolution_status: Decision,
	overrides: Partial<ReviewMatch> = {},
): ReviewMatch {
	return {
		customer_id: "c-1",
		source_list: "OFAC_SDN",
		review_state: "CURRENT",
		resolution_status,
		...overrides,
	} as ReviewMatch;
}

function words(
	stamp: string | null,
	{
		loaded = stamp,
		catalog = LISTS,
		matches = [],
		leftOut = 0,
		checking = false,
	}: {
		loaded?: string | null;
		catalog?: ReadonlyArray<CatalogListInfo>;
		matches?: ReadonlyArray<Decision | ReviewMatch>;
		leftOut?: number;
		checking?: boolean;
	} = {},
) {
	return screeningWords(
		screeningStateFor(
			screeningSummaries(
				matches.map((found) =>
					typeof found === "string" ? match(found) : found,
				),
			),
			{
				customer_id: "c-1",
				screened_list_version: stamp,
				matches_left_out: leftOut,
			},
			{ version: loaded, catalog, failed: false, checking },
			NOW,
		),
		t,
		NOW,
	);
}

describe("screeningWords", () => {
	it("a full check without matches says just that", () => {
		expect(words(stampOf(LISTS))).toEqual({
			badge: "No matches",
			details: [],
		});
	});

	it("a check of the US list only names it, and the lists left out", () => {
		expect(words(US_ONLY)).toEqual({
			badge: "US list only",
			details: [
				"No match on the US list.",
				"The UN, EU and UK lists were not searched.",
			],
		});
	});

	it("a check against old lists gives their date", () => {
		const old = publishedLists("2026-06-19");
		expect(words(stampOf(old), { catalog: old })).toEqual({
			badge: "Old lists",
			details: [
				"No match on the US, UN, EU and UK lists.",
				"The US, UN, EU and UK lists are from 19 June 2026 (196 days old). People put on the lists after that day are not in our copy.",
			],
		});
	});

	it("a check that searched nothing says it was no check", () => {
		expect(words("")).toEqual({
			badge: "Not checked",
			details: ["No list was searched."],
		});
	});

	it("a customer nobody checked the way we check now is asked to be checked", () => {
		expect(words(null, { loaded: US_ONLY })).toEqual({
			badge: "Check again",
			details: ["Not checked yet the way we compare names now."],
		});
	});

	it("says nothing but that while the customer is being checked", () => {
		expect(words(null, { loaded: US_ONLY, checking: true })).toEqual({
			badge: "Checking",
			details: [],
		});
	});

	it("keeps the matches of an older check on the row, and says how old it is", () => {
		const older = {
			loaded: stampOf(LISTS),
			matches: ["PENDING"],
		} as const;
		expect(words("OFAC_SDN@2026-12-03", older)).toEqual({
			badge: "1 to review",
			details: [
				"Last checked against US (3 December 2026), not yet against the lists used now.",
			],
		});
		expect(words(null, { ...older, checking: true })).toEqual({
			badge: "1 to review",
			details: [],
		});
	});

	it("does not talk about lists when the matches could not be read", () => {
		const view = screeningStateFor(
			null,
			{
				customer_id: "c-1",
				screened_list_version: US_ONLY,
				matches_left_out: 0,
			},
			{ version: US_ONLY, catalog: LISTS, failed: false, checking: false },
			NOW,
		);
		expect(screeningWords(view, t, NOW)).toEqual({
			badge: "Not checked",
			details: [],
		});
	});

	it("says how many matches come after the ones to review", () => {
		expect(
			words(stampOf(LISTS), { matches: ["PENDING", "PENDING"], leftOut: 25 }),
		).toEqual({ badge: "2 to review, then 25 more", details: [] });
	});

	it("says how many are left when the ones shown are decided, never that there is no match", () => {
		expect(
			words(US_ONLY, { matches: ["FALSE_POSITIVE"], leftOut: 25 }),
		).toEqual({
			badge: "25 more to check",
			details: [
				"Check again to see the next ones.",
				"The UN, EU and UK lists were not searched.",
			],
		});
	});

	it("says how many are left beside a confirmed match", () => {
		expect(
			words(stampOf(LISTS), { matches: ["TRUE_POSITIVE"], leftOut: 25 }),
		).toEqual({
			badge: "Confirmed match, 25 more to check",
			details: ["Check again to see the next ones."],
		});
	});

	it("a check from before the lists changed says what it was, with its date", () => {
		expect(words("OFAC_SDN@2026-12-03", { loaded: stampOf(LISTS) })).toEqual({
			badge: "Check again",
			details: [
				"Last checked against US (3 December 2026), not yet against the lists used now.",
			],
		});
	});

	it("dismissed matches are not reported as no match", () => {
		expect(words(US_ONLY, { matches: ["FALSE_POSITIVE"] })).toEqual({
			badge: "US list only",
			details: [
				"Every match found was dismissed in review.",
				"The UN, EU and UK lists were not searched.",
			],
		});
	});

	it("matches to review still say which lists were left out", () => {
		expect(words(US_ONLY, { matches: ["PENDING", "PENDING"] })).toEqual({
			badge: "2 to review",
			details: ["The UN, EU and UK lists were not searched."],
		});
	});

	it("a match on a list the last check left out says so, and names that list once", () => {
		const onEu = { source_list: "EU_CONSOLIDATED" };
		expect(words(US_ONLY, { matches: [match("TRUE_POSITIVE", onEu)] })).toEqual(
			{
				badge: "Confirmed match",
				details: [
					"Found on the EU list, which the last check did not search.",
					"The UN and UK lists were not searched.",
				],
			},
		);
		expect(
			words(US_ONLY, {
				matches: [
					match("PENDING", onEu),
					match("PENDING", { source_list: "UK_OFSI" }),
					match("PENDING", { source_list: "UN_CONSOLIDATED" }),
				],
			}),
		).toEqual({
			badge: "3 to review",
			details: [
				"Found on the EU, UK and UN lists, which the last check did not search.",
			],
		});
	});

	it("does not say so when the last check found one of them itself", () => {
		const matches = [
			match("PENDING", { source_list: "EU_CONSOLIDATED" }),
			match("PENDING"),
		];
		expect(words(US_ONLY, { matches }).details).toEqual([
			"The UN, EU and UK lists were not searched.",
		]);
	});

	it("speaks of the matches the badge speaks of, not of those already dismissed", () => {
		const matches = [
			match("TRUE_POSITIVE", { source_list: "EU_CONSOLIDATED" }),
			match("FALSE_POSITIVE"),
		];
		expect(words(US_ONLY, { matches }).details).toContain(
			"Found on the EU list, which the last check did not search.",
		);
	});

	it("a confirmed match that is on its list no more stays, and says so", () => {
		const gone = match("TRUE_POSITIVE", { review_state: "NOT_FOUND" });
		expect(words(stampOf(LISTS), { matches: [gone] })).toEqual({
			badge: "Confirmed match",
			details: ["Not in the results of the last check."],
		});
		// One of two is still listed: then the check did confirm the badge.
		expect(
			words(stampOf(LISTS), { matches: [gone, match("TRUE_POSITIVE")] }),
		).toEqual({ badge: "Confirmed match", details: [] });
	});

	it("claims nothing about the lists when nobody can tell which were searched", () => {
		expect(words("unreadable", { matches: ["TRUE_POSITIVE"] })).toEqual({
			badge: "Confirmed match",
			details: [
				"We don't know which lists this was checked against. Check again.",
			],
		});
	});

	it("says nothing about the lists before they are loaded", () => {
		expect(words(US_ONLY, { loaded: null })).toEqual({
			badge: "Lists loading",
			details: [],
		});
	});
});

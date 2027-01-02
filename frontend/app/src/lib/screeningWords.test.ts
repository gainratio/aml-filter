import type { CatalogListInfo } from "@amlfilter/browser";
import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import type { ReviewMatch } from "./api";
import { screeningStateFor, screeningSummaries } from "./customerScreening";
import { rowWords, screeningWords } from "./screeningWords";

// What a customer's row, and the spreadsheet made from it, say about the last
// check. Pinned on purpose: a shop owner reads these as the answer.
const t = i18n.getFixedT("en", "customers");
const NOW = new Date("2027-01-01T18:00:00Z");

const TODAY = "2027-01-01";
const LISTS = publishedLists(TODAY);
const US_ONLY = stampOf([publishedList("OFAC_SDN", TODAY)]);

interface LastCheck {
	loaded?: string | null;
	catalog?: ReadonlyArray<CatalogListInfo>;
	matches?: ReadonlyArray<ReviewMatch["resolution_status"]>;
	leftOut?: number;
	checking?: boolean;
}

function viewOf(
	stamp: string | null,
	{
		loaded = stamp,
		catalog = LISTS,
		matches = [],
		leftOut = 0,
		checking = false,
	}: LastCheck = {},
) {
	return screeningStateFor(
		screeningSummaries(
			matches.map(
				(resolution_status) =>
					({ customer_id: "c-1", resolution_status }) as ReviewMatch,
			),
		),
		{
			customer_id: "c-1",
			screened_list_version: stamp,
			matches_left_out: leftOut,
		},
		{ version: loaded, catalog, failed: false, checking },
		NOW,
	);
}

const words = (stamp: string | null, check?: LastCheck) =>
	screeningWords(viewOf(stamp, check), t, NOW);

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

	it("says nothing about the lists before they are loaded", () => {
		expect(words(US_ONLY, { loaded: null })).toEqual({
			badge: "Lists loading",
			details: [],
		});
	});
});

// What holds for every customer stands once above the table, so a row says only
// what is different about this one.
describe("rowWords", () => {
	const old = publishedLists("2026-06-19");

	it.each<[string, string | null, LastCheck, string, string[]]>([
		["one list was searched", US_ONLY, {}, "US list only", []],
		["the lists are old", stampOf(old), { catalog: old }, "Old lists", []],
		[
			"every match was dismissed",
			US_ONLY,
			{ matches: ["FALSE_POSITIVE"] },
			"US list only",
			["Every match found was dismissed in review."],
		],
		[
			"more matches come after these",
			US_ONLY,
			{ matches: ["FALSE_POSITIVE"], leftOut: 25 },
			"25 more to check",
			["Check again to see the next ones."],
		],
		[
			"this one was last checked against other lists",
			"OFAC_SDN@2026-12-03",
			{ loaded: stampOf(LISTS) },
			"Check again",
			[
				"Last checked against US (3 December 2026), not yet against the lists used now.",
			],
		],
	])("when %s", (_case, stamp, check, badge, details) => {
		expect(rowWords(viewOf(stamp, check), t)).toEqual({ badge, details });
	});
});

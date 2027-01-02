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

function words(
	stamp: string | null,
	{
		loaded = stamp,
		catalog = LISTS,
		matches = [],
	}: {
		loaded?: string | null;
		catalog?: ReadonlyArray<CatalogListInfo>;
		matches?: ReadonlyArray<ReviewMatch["resolution_status"]>;
	} = {},
) {
	return screeningWords(
		screeningStateFor(
			screeningSummaries(
				matches.map(
					(resolution_status) =>
						({ customer_id: "c-1", resolution_status }) as ReviewMatch,
				),
			),
			{ customer_id: "c-1", screened_list_version: stamp },
			{ version: loaded, catalog, failed: false },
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

	it("a record without its lists asks for a new check", () => {
		expect(words(null, { loaded: US_ONLY })).toEqual({
			badge: "Check again",
			details: [
				"We don't know which lists this was checked against. Check again.",
			],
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

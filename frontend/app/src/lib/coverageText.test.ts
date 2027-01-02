import type { CatalogListInfo } from "@amlfilter/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../i18n";
import {
	coverageSentences,
	datedNames,
	listAgeText,
	listDates,
	listLimits,
	listNames,
} from "./coverageText";
import { listCoverage } from "./listCoverage";

// The sentences are pinned on purpose: they are what stands between a partial
// check and a reader who takes it for an all-clear.
const t = i18n.getFixedT("en", "common");
const NOW = new Date("2027-01-01T18:00:00Z");
const TODAY = "2027-01-01T06:10:00Z";

function entry(id: string, fetchedAt = TODAY): CatalogListInfo {
	return {
		id,
		title: id,
		version: "v1",
		entitiesCount: 10,
		fetchedAt,
		agedFrom: "fetchedAt",
		sourceUpdatedAt: null,
		stale: false,
		staleReason: null,
	};
}

const US = entry("OFAC_SDN");
const UN = entry("UN_CONSOLIDATED");
const EU = entry("EU_CONSOLIDATED");
const UK = entry("UK_OFSI");
const CATALOG = [US, UN, EU, UK];

function sentences(
	ids: ReadonlyArray<string> | null,
	catalog: ReadonlyArray<CatalogListInfo> | null = CATALOG,
) {
	const searched =
		ids === null ? null : Object.fromEntries(ids.map((id) => [id, "v1"]));
	return coverageSentences(listCoverage(searched, catalog, NOW), t, NOW);
}

describe("listLimits — what our copies of the lists leave out", () => {
	it("says that OFAC has more lists, and which UK entries we keep", () => {
		const text = listLimits(CATALOG, t);
		expect(text).toMatch(/main OFAC list \(SDN\)/);
		expect(text).toMatch(/OFAC's smaller lists are not included/);
		expect(text).toMatch(/UK list: only the entries with an asset freeze/);
	});

	it("speaks only about the lists that were searched", () => {
		expect(listLimits([US], t)).not.toMatch(/UK/);
		expect(listLimits([UN, EU], t)).toBe("");
	});
});

describe("coverageSentences — what a check did not cover", () => {
	it("names every list that was left out", () => {
		expect(sentences(["OFAC_SDN"])).toEqual([
			"The UN, EU and UK lists were not searched.",
		]);
		expect(sentences(["OFAC_SDN", "UN_CONSOLIDATED", "UK_OFSI"])).toEqual([
			"The EU list was not searched.",
		]);
	});

	it("gives an old list's date, its age and what that means", () => {
		const old = [entry("OFAC_SDN", "2026-06-19T00:00:00Z"), UN, EU, UK];
		expect(
			sentences(
				old.map(({ id }) => id),
				old,
			),
		).toEqual([
			"The US list is from 19 June 2026 (196 days old). People put on the list after that day are not in our copy.",
		]);
	});

	it("puts old lists with the same date in one sentence", () => {
		const old = [
			entry("OFAC_SDN", "2026-06-19T00:00:00Z"),
			entry("UN_CONSOLIDATED", "2026-06-19T05:00:00Z"),
			entry("EU_CONSOLIDATED", "2026-12-20T00:00:00Z"),
			UK,
		];
		expect(
			sentences(
				old.map(({ id }) => id),
				old,
			),
		).toEqual([
			"The US and UN lists are from 19 June 2026 (196 days old). People put on the lists after that day are not in our copy.",
			"The EU list is from 20 December 2026 (12 days old). People put on the list after that day are not in our copy.",
		]);
	});

	it("says both when a list was left out and another is old", () => {
		const lists = [entry("OFAC_SDN", "2026-06-19T00:00:00Z"), EU];
		expect(sentences(["OFAC_SDN"], lists)).toEqual([
			"The EU list was not searched.",
			"The US list is from 19 June 2026 (196 days old). People put on the list after that day are not in our copy.",
		]);
	});

	it("admits when it cannot tell how old a list is", () => {
		expect(sentences(["OFAC_SDN"], [entry("OFAC_SDN", "not a date")])).toEqual([
			"We can't tell how old the US list is.",
		]);
	});

	it("blames the clock for a list that is dated after it", () => {
		expect(
			sentences(["OFAC_SDN"], [entry("OFAC_SDN", "2027-01-20T00:00:00Z")]),
		).toEqual([
			"We can't tell how old the US list is. The clock on this device seems to be behind: check its date and time.",
		]);
	});

	it("says so when nothing was searched, or nobody knows what was", () => {
		expect(sentences([])).toEqual(["No list was searched."]);
		expect(sentences(null)).toEqual([
			"We don't know which lists this was checked against. Check again.",
		]);
	});

	it("says so when it cannot see whether there are more lists", () => {
		expect(sentences(["OFAC_SDN"], null)).toEqual([
			"We could not see whether there are more lists. Reload the page and check again.",
		]);
	});

	it("has nothing to say about a full check", () => {
		expect(sentences(CATALOG.map(({ id }) => id))).toEqual([]);
	});
});

describe("the names and dates of lists", () => {
	const searched = (lists: ReadonlyArray<CatalogListInfo>) =>
		listCoverage(
			Object.fromEntries(lists.map(({ id, version }) => [id, version])),
			lists,
			NOW,
		).searched;

	it("joins names the way a person writes them", () => {
		expect(listNames(CATALOG, t)).toBe("US, UN, EU and UK");
		expect(listNames([EU], t)).toBe("EU");
	});

	it("falls back to the title of a list it has no short name for", () => {
		const swiss = { ...US, id: "CH_SECO", title: "Swiss SECO" };
		expect(listNames([swiss], t)).toBe("Swiss SECO");
	});

	it("says one shared date once, and differing dates per list", () => {
		expect(listDates(searched(CATALOG), t)).toBe("1 January 2027");
		const yesterday = entry("EU_CONSOLIDATED", "2026-12-31T06:10:00Z");
		expect(listDates(searched([US, yesterday]), t)).toBe(
			"US (1 January 2027), EU (31 December 2026)",
		);
	});

	it("never invents a date", () => {
		expect(datedNames(searched([entry("OFAC_SDN", "not a date")]), t)).toBe(
			"US (date not known)",
		);
	});
});

describe("list dates in California, where it is still the evening before", () => {
	const TONIGHT = "2027-01-02T03:25:00Z"; // 7:25 in the evening of 1 January
	const LATER = new Date("2027-01-02T06:25:00Z");
	const dates = (list: CatalogListInfo) =>
		listDates(
			listCoverage({ [list.id]: list.version }, [list], LATER).searched,
			t,
		);

	beforeEach(() => vi.stubEnv("TZ", "America/Los_Angeles"));
	afterEach(() => vi.unstubAllEnvs());

	it("gives the day it was there, never a day that is still to come", () => {
		const list = entry("OFAC_SDN", TONIGHT);
		expect(dates(list)).toBe("1 January 2027");
		expect(listAgeText(list, t, LATER).text).toBe(
			"updated 3 hours ago (1 January 2027)",
		);
	});

	// An old check left only the day its list was published, by London's clock.
	it("reads a bare day as its first minute, so the date is never too new", () => {
		const { searched } = listCoverage({ OFAC_SDN: "2026-12-30" }, [US], LATER);
		expect(listDates(searched, t)).toBe("29 December 2026");
	});
});

describe("listAgeText — how old a list on offer is", () => {
	const old = entry("OFAC_SDN", "2026-06-19T00:00:00Z");

	it("gives the age and the date of a recent list", () => {
		expect(listAgeText(US, t, NOW)).toEqual({
			text: "updated 11 hours ago (1 January 2027)",
			outOfDate: false,
		});
	});

	it("warns about an old one, whatever the website says about it", () => {
		expect(listAgeText(old, t, NOW)).toEqual({
			text: "Not updated for 196 days (last update 19 June 2026)",
			outOfDate: true,
		});
	});

	it("says why our website could not refresh it, and warns once it is old", () => {
		const missed = { stale: true, staleReason: "the feed was down" };
		expect(listAgeText({ ...US, ...missed }, t, NOW)).toEqual({
			text: "Not updated for 11 hours (last update 1 January 2027): the feed was down",
			outOfDate: false,
		});
		expect(listAgeText({ ...old, ...missed }, t, NOW)).toEqual({
			text: "Not updated for 196 days (last update 19 June 2026): the feed was down",
			outOfDate: true,
		});
	});

	it("never claims a list's own update time when only the bundle's is known", () => {
		const list = { ...US, agedFrom: "generatedAt" as const };
		expect(listAgeText(list, t, NOW).text).toBe(
			"in the copy we built 11 hours ago (1 January 2027)",
		);
	});

	it("says the age is unknown rather than implying it is fresh", () => {
		for (const list of [null, entry("OFAC_SDN", "not a date")]) {
			expect(listAgeText(list, t, NOW)).toEqual({
				text: "We can't tell how old this list is",
				outOfDate: true,
			});
		}
	});
});

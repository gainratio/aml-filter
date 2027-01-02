import type { CatalogListInfo } from "@amlfilter/browser";
import { describe, expect, it } from "vitest";
import {
	checkCoverage,
	downloadBytes,
	listCoverage,
	OLD_LIST_AFTER_DAYS,
} from "./listCoverage";

const NOW = new Date("2027-01-01T18:00:00Z");
const TODAY = "2027-01-01T06:10:00Z";

function entry(
	id: string,
	overrides: Partial<CatalogListInfo> = {},
): CatalogListInfo {
	return {
		id,
		title: id,
		version: "2027-01-01",
		entitiesCount: 10,
		fetchedAt: TODAY,
		agedFrom: "fetchedAt",
		sourceUpdatedAt: null,
		stale: false,
		staleReason: null,
		...overrides,
	};
}

const CATALOG = [entry("OFAC_SDN"), entry("EU_CONSOLIDATED"), entry("UK_OFSI")];
const ALL = {
	OFAC_SDN: "2027-01-01",
	EU_CONSOLIDATED: "2027-01-01",
	UK_OFSI: "2027-01-01",
};

describe("listCoverage — when may 'no match' look like an all-clear?", () => {
	it("only when every list was searched and every copy is recent", () => {
		const coverage = listCoverage(ALL, CATALOG, NOW);
		expect(coverage.kind).toBe("full");
		expect(coverage.notSearched).toEqual([]);
	});

	it("not when even one list was left out", () => {
		const { EU_CONSOLIDATED: _, ...withoutEu } = ALL;
		const coverage = listCoverage(withoutEu, CATALOG, NOW);
		expect(coverage.kind).toBe("partial");
		expect(coverage.searched.map((list) => list.id)).toEqual([
			"OFAC_SDN",
			"UK_OFSI",
		]);
		expect(coverage.notSearched.map((list) => list.id)).toEqual([
			"EU_CONSOLIDATED",
		]);
	});

	it("not when nothing was searched", () => {
		expect(listCoverage({}, CATALOG, NOW).kind).toBe("none");
	});

	it("not when nobody knows what was searched, or which lists there are", () => {
		expect(listCoverage(null, CATALOG, NOW).kind).toBe("unknown");
		expect(listCoverage(ALL, null, NOW).kind).toBe("unknown");
		expect(listCoverage(ALL, [], NOW).kind).toBe("unknown");
	});

	it("a list a later website release adds counts as not searched", () => {
		const coverage = listCoverage(ALL, [...CATALOG, entry("NEW_LIST")], NOW);
		expect(coverage.kind).toBe("partial");
	});
});

describe("listCoverage — an old copy of a list", () => {
	function kindAt(fetchedAt: string, stale = false) {
		const catalog = [
			entry("OFAC_SDN", { fetchedAt, stale }),
			entry("EU_CONSOLIDATED"),
			entry("UK_OFSI"),
		];
		return listCoverage(ALL, catalog, NOW).kind;
	}

	it("pins the limit: two days", () => {
		expect(OLD_LIST_AFTER_DAYS).toBe(2);
	});

	it("is out of date from exactly two days on", () => {
		expect(kindAt("2026-12-30T18:00:01Z")).toBe("full");
		expect(kindAt("2026-12-30T18:00:00Z")).toBe("outOfDate");
		expect(kindAt("2026-06-19T00:00:00Z")).toBe("outOfDate");
	});

	it("goes by its age alone: one refresh our website missed changes nothing", () => {
		expect(kindAt("2026-12-31T06:10:00Z", true)).toBe("full");
		expect(kindAt("2026-12-30T06:10:00Z", true)).toBe("outOfDate");
	});

	it("is out of date when its age cannot be read", () => {
		expect(kindAt("not a date")).toBe("outOfDate");
	});

	it("is out of date when it is dated after this device's clock", () => {
		expect(kindAt("2027-01-01T18:00:01Z")).toBe("outOfDate");
		expect(kindAt("2027-01-20T00:00:00Z")).toBe("outOfDate");
	});

	it("left-out lists weigh more than old ones, so the kind stays partial", () => {
		const old = [
			entry("OFAC_SDN", { fetchedAt: "2026-06-19T00:00:00Z" }),
			entry("UK_OFSI"),
		];
		expect(listCoverage({ OFAC_SDN: "2027-01-01" }, old, NOW).kind).toBe(
			"partial",
		);
	});
});

describe("listCoverage — the date of each searched list", () => {
	function dateOf(version: string, catalogVersion: string) {
		const catalog = [entry("OFAC_SDN", { version: catalogVersion })];
		return listCoverage({ OFAC_SDN: version }, catalog, NOW).searched[0]
			?.fetchedAt;
	}

	it("comes from the catalog when it is the same copy", () => {
		expect(dateOf("demo-1", "demo-1")).toBe(TODAY);
	});

	it("comes from the version itself for an earlier copy, which is its date", () => {
		expect(dateOf("2026-12-03", "2027-01-01")).toBe("2026-12-03");
	});

	it("is unknown, and so out of date, when neither can say", () => {
		const coverage = listCoverage(
			{ OFAC_SDN: "demo-1" },
			[entry("OFAC_SDN", { version: "demo-2" })],
			NOW,
		);
		expect(coverage.searched[0]?.fetchedAt).toBeNull();
		expect(coverage.kind).toBe("outOfDate");
	});
});

describe("checkCoverage — what a stored check covered", () => {
	it("reads the lists off the stamp the check left on the customer", () => {
		const coverage = checkCoverage("OFAC_SDN@2027-01-01", CATALOG, NOW);
		expect(coverage.kind).toBe("partial");
		expect(coverage.searched.map((list) => list.id)).toEqual(["OFAC_SDN"]);
	});

	it.each([null, "garbage"])(
		"a row without a readable stamp (%j) is unknown, never clear",
		(stamp) => {
			expect(checkCoverage(stamp, CATALOG, NOW).kind).toBe("unknown");
		},
	);
});

describe("downloadBytes — the size on the 'search all lists' button", () => {
	it("says 22 MB for the lists a phone leaves out on 1 January 2027", () => {
		// Measured on aml-filter.com that day, see BYTES_PER_ENTRY.
		const leftOut = [
			entry("EU_CONSOLIDATED", { entitiesCount: 8_009 }),
			entry("UN_CONSOLIDATED", { entitiesCount: 1_008 }),
			entry("UK_OFSI", { entitiesCount: 5_791 }),
		];
		expect(Math.round(downloadBytes(leftOut) / 1e6)).toBe(22);
	});
});

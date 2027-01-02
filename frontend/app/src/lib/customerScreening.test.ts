import type { CatalogListInfo } from "@amlfilter/browser";
import { describe, expect, it, vi } from "vitest";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import type { ReviewMatch } from "./api";
import {
	listAllReviewMatches,
	REVIEW_PAGE_SIZE,
	screeningStateFor,
	screeningSummaries,
	screeningSummaryFor,
} from "./customerScreening";

function match(overrides: Partial<ReviewMatch> = {}): ReviewMatch {
	return {
		match_id: "m-1",
		tier: "STRONG",
		match_score: 0.9,
		match_type: "WHITELIST_VS_BLACKLIST",
		resolution_status: "PENDING",
		reviewer_id: null,
		review_notes: null,
		detected_at: "2026-10-01T00:00:00Z",
		customer_id: "c-1",
		customer_reference: "REF-1",
		customer_name: "Someone",
		sanctioned_name: "Listed Person",
		source_list: "OFAC_SDN",
		review_state: "CURRENT",
		...overrides,
	};
}

describe("screeningSummaryFor — what the customer row says about screening", () => {
	it("a customer with no matches is clear", () => {
		const summaries = screeningSummaries([match({ customer_id: "other" })]);
		expect(screeningSummaryFor(summaries, "c-1")).toEqual({
			state: "clear",
			open: 0,
		});
	});

	it("counts every match still waiting for a decision", () => {
		const summaries = screeningSummaries([
			match({ match_id: "a" }),
			match({ match_id: "b" }),
			match({ match_id: "c", resolution_status: "FALSE_POSITIVE" }),
		]);
		expect(screeningSummaryFor(summaries, "c-1")).toEqual({
			state: "toReview",
			open: 2,
		});
	});

	it("a decided match that CHANGED needs review again", () => {
		const summaries = screeningSummaries([
			match({ resolution_status: "FALSE_POSITIVE", review_state: "CHANGED" }),
		]);
		expect(screeningSummaryFor(summaries, "c-1").state).toBe("toReview");
	});

	it("a confirmed match outranks dismissed ones", () => {
		const summaries = screeningSummaries([
			match({ match_id: "a", resolution_status: "FALSE_POSITIVE" }),
			match({ match_id: "b", resolution_status: "TRUE_POSITIVE" }),
		]);
		expect(screeningSummaryFor(summaries, "c-1")).toEqual({
			state: "confirmed",
			open: 0,
		});
	});

	it("matches all ruled out read as cleared after review", () => {
		const summaries = screeningSummaries([
			match({ match_id: "a", resolution_status: "FALSE_POSITIVE" }),
			match({ match_id: "b", resolution_status: "RESOLVED" }),
		]);
		expect(screeningSummaryFor(summaries, "c-1").state).toBe("cleared");
	});
});

describe("listAllReviewMatches — every match, not just the first page", () => {
	it("pins the page size", () => {
		expect(REVIEW_PAGE_SIZE).toBe(500);
	});

	it("keeps reading pages until a short page, so no customer looks clear by truncation", async () => {
		const full = Array.from({ length: REVIEW_PAGE_SIZE }, (_, i) =>
			match({ match_id: `p1-${i}`, customer_id: "busy" }),
		);
		const last = [match({ match_id: "p2-0", customer_id: "c-late" })];
		const list = vi
			.fn<
				(params: { limit: number; offset: number }) => Promise<ReviewMatch[]>
			>()
			.mockResolvedValueOnce(full)
			.mockResolvedValueOnce(last);

		const all = await listAllReviewMatches(list);

		expect(all).toHaveLength(REVIEW_PAGE_SIZE + 1);
		expect(list).toHaveBeenNthCalledWith(1, {
			limit: REVIEW_PAGE_SIZE,
			offset: 0,
		});
		expect(list).toHaveBeenNthCalledWith(2, {
			limit: REVIEW_PAGE_SIZE,
			offset: REVIEW_PAGE_SIZE,
		});
		expect(screeningSummaryFor(screeningSummaries(all), "c-late").state).toBe(
			"toReview",
		);
	});
});

const NOW = new Date("2027-01-01T18:00:00Z");

const TODAY = "2027-01-01";
const LISTS = publishedLists(TODAY);
const ALL = stampOf(LISTS);
const US_ONLY = stampOf([publishedList("OFAC_SDN", TODAY)]);

describe("screeningStateFor — clear needs proof of a full, current check", () => {
	const clean = screeningSummaries([]);
	const dismissed = screeningSummaries([
		match({ resolution_status: "FALSE_POSITIVE" }),
	]);

	/** The state of a customer checked with `stamp` while `loaded` is in use. */
	function stateOf(
		stamp: string | null,
		loaded: string | null,
		summaries: typeof clean | null = clean,
		catalog: ReadonlyArray<CatalogListInfo> | null = LISTS,
		failed = false,
	) {
		return screeningStateFor(
			summaries,
			{ customer_id: "c-1", screened_list_version: stamp },
			{ version: loaded, catalog, failed },
			NOW,
		).state;
	}

	it("every list searched, none out of date, no matches: clear", () => {
		expect(stateOf(ALL, ALL)).toBe("clear");
		expect(stateOf(ALL, ALL, dismissed)).toBe("cleared");
	});

	it("only some lists searched: partial, never clear", () => {
		expect(stateOf(US_ONLY, US_ONLY)).toBe("partial");
		expect(stateOf(US_ONLY, US_ONLY, dismissed)).toBe("partialCleared");
	});

	it("searched an old copy of the lists: partial, never clear", () => {
		const old = publishedLists("2026-06-19");
		expect(stateOf(stampOf(old), stampOf(old), clean, old)).toBe("partial");
	});

	it("every list switched off: partial, never clear", () => {
		expect(stateOf("", "")).toBe("partial");
	});

	it("nothing on record about the check: check again", () => {
		expect(stateOf(null, ALL)).toBe("checkAgain");
		expect(stateOf(null, ALL, dismissed)).toBe("checkAgain");
	});

	it("checked against other lists than the ones in use: check again", () => {
		expect(stateOf(US_ONLY, ALL)).toBe("checkAgain");
		// A full check followed by a switch to fewer lists must not stay clear.
		expect(stateOf(ALL, US_ONLY)).toBe("checkAgain");
	});

	it("a newer copy of the same lists is in use: check again, never clear", () => {
		const yesterday = stampOf(publishedLists("2026-12-31"));
		expect(stateOf(yesterday, ALL)).toBe("checkAgain");
		expect(stateOf(yesterday, ALL, dismissed)).toBe("checkAgain");
	});

	it("nobody can say which lists there are: partial, never clear", () => {
		expect(stateOf(ALL, ALL, clean, null)).toBe("partial");
	});

	it("lists not loaded yet: loading, never clear", () => {
		expect(stateOf(ALL, null)).toBe("listsLoading");
	});

	it("matches could not be read, or the engine did not start: unknown", () => {
		expect(stateOf(ALL, ALL, null)).toBe("unknown");
		expect(stateOf(ALL, null, clean, null, true)).toBe("unknown");
	});

	it("open matches show whatever the check covered", () => {
		const open = screeningSummaries([match()]);
		expect(stateOf(ALL, null, open)).toBe("toReview");
		expect(stateOf(US_ONLY, US_ONLY, open)).toBe("toReview");
	});
});

import type { CatalogListInfo } from "@amlfilter/browser";
import { describe, expect, it } from "vitest";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import type { ReviewMatch } from "./api";
import {
	needsCheck,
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
		named_as: null,
		...overrides,
	};
}

describe("screeningSummaryFor — what the customer row says about screening", () => {
	it("a customer with no matches is clear", () => {
		const summaries = screeningSummaries([match({ customer_id: "other" })]);
		expect(screeningSummaryFor(summaries, "c-1")).toMatchObject({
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
		expect(screeningSummaryFor(summaries, "c-1")).toMatchObject({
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
		expect(screeningSummaryFor(summaries, "c-1")).toMatchObject({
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

	/** The view of a customer checked with `stamp` while `loaded` is in use. */
	function viewOf(
		stamp: string | null,
		loaded: string | null,
		{
			summaries = clean,
			catalog = LISTS,
			failed = false,
			checking = false,
			leftOut = 0,
		}: {
			summaries?: typeof clean | null;
			catalog?: ReadonlyArray<CatalogListInfo> | null;
			failed?: boolean;
			checking?: boolean;
			leftOut?: number;
		} = {},
	) {
		return screeningStateFor(
			summaries,
			{
				customer_id: "c-1",
				screened_list_version: stamp,
				matches_left_out: leftOut,
			},
			{ version: loaded, catalog, failed, checking },
			NOW,
		);
	}

	const stateOf = (...args: Parameters<typeof viewOf>) => viewOf(...args).state;

	it("every list searched, none out of date, no matches: clear", () => {
		expect(stateOf(ALL, ALL)).toBe("clear");
		expect(stateOf(ALL, ALL, { summaries: dismissed })).toBe("cleared");
	});

	it("only some lists searched: partial, never clear", () => {
		expect(stateOf(US_ONLY, US_ONLY)).toBe("partial");
		expect(stateOf(US_ONLY, US_ONLY, { summaries: dismissed })).toBe(
			"partialCleared",
		);
	});

	it("searched an old copy of the lists: partial, never clear", () => {
		const old = publishedLists("2026-06-19");
		expect(stateOf(stampOf(old), stampOf(old), { catalog: old })).toBe(
			"partial",
		);
	});

	it("every list switched off: partial, never clear", () => {
		expect(stateOf("", "")).toBe("partial");
	});

	it("nothing on record about the check: check again", () => {
		expect(stateOf(null, ALL)).toBe("checkAgain");
		expect(stateOf(null, ALL, { summaries: dismissed })).toBe("checkAgain");
	});

	it("checked against other lists than the ones in use: check again", () => {
		expect(stateOf(US_ONLY, ALL)).toBe("checkAgain");
		// A full check followed by a switch to fewer lists must not stay clear.
		expect(stateOf(ALL, US_ONLY)).toBe("checkAgain");
	});

	it("a newer copy of the same lists is in use: check again, never clear", () => {
		const yesterday = stampOf(publishedLists("2026-12-31"));
		expect(stateOf(yesterday, ALL)).toBe("checkAgain");
		expect(stateOf(yesterday, ALL, { summaries: dismissed })).toBe(
			"checkAgain",
		);
	});

	it("nobody can say which lists there are: partial, never clear", () => {
		expect(stateOf(ALL, ALL, { catalog: null })).toBe("partial");
	});

	it("lists not loaded yet: loading, never clear", () => {
		expect(stateOf(ALL, null)).toBe("listsLoading");
	});

	it("matches could not be read, or the engine did not start: unknown", () => {
		expect(stateOf(ALL, ALL, { summaries: null })).toBe("unknown");
		expect(stateOf(ALL, null, { catalog: null, failed: true })).toBe("unknown");
	});

	it("open matches show whatever the check covered", () => {
		const open = screeningSummaries([match()]);
		expect(stateOf(ALL, null, { summaries: open })).toBe("toReview");
		expect(stateOf(US_ONLY, US_ONLY, { summaries: open })).toBe("toReview");
	});

	it("matches the last check had no room for: more to check, never clear", () => {
		for (const stamp of [ALL, US_ONLY]) {
			const view = viewOf(stamp, stamp, { summaries: dismissed, leftOut: 25 });
			expect(view).toMatchObject({ state: "moreToCheck", open: 0, more: 25 });
			expect(needsCheck(view)).toBe(true);
		}
	});

	it("matches still open come before the ones there was no room for", () => {
		const view = viewOf(ALL, ALL, {
			summaries: screeningSummaries([match()]),
			leftOut: 25,
		});
		expect(view).toMatchObject({ state: "toReview", open: 1, more: 25 });
		// Another check would only bring the same ones until these are decided.
		expect(needsCheck(view)).toBe(false);
	});

	it("a confirmed match does not hide that there is more to check", () => {
		const view = viewOf(ALL, ALL, {
			summaries: screeningSummaries([
				match({ resolution_status: "TRUE_POSITIVE" }),
			]),
			leftOut: 25,
		});
		expect(view).toMatchObject({ state: "confirmed", more: 25 });
		expect(needsCheck(view)).toBe(true);
	});

	it("while a check runs, whoever is due for it is being checked", () => {
		expect(stateOf(null, ALL, { checking: true })).toBe("checking");
		expect(stateOf(US_ONLY, ALL, { checking: true })).toBe("checking");
		expect(stateOf(ALL, ALL, { checking: true })).toBe("clear");
	});

	it("only a check against the lists in use now is a check", () => {
		expect(needsCheck(viewOf(ALL, ALL))).toBe(false);
		expect(needsCheck(viewOf(null, ALL))).toBe(true);
		const open = screeningSummaries([match()]);
		expect(needsCheck(viewOf(US_ONLY, ALL, { summaries: open }))).toBe(true);
		// Before the lists are loaded, only a customer without any proof is known to
		// need one.
		expect(needsCheck(viewOf(null, null))).toBe(true);
		expect(needsCheck(viewOf(ALL, null))).toBe(false);
	});
});

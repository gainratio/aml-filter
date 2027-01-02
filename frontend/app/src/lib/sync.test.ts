import type { CatalogListInfo } from "@amlfilter/browser";
import type { SyncResult } from "@amlfilter/workstation";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { publishedList, publishedLists, stampOf } from "../test/lists";
import { useIsChecking } from "./checking";
import {
	checkForWatchlistUpdates,
	newsText,
	onRescreen,
	runWatchlistSync,
	syncSummaryText,
	syncToAnnounce,
} from "./sync";
import type { WorkstationHandle } from "./workstation";

function makeHandle(
	version: string | null,
	result?: SyncResult,
): { handle: WorkstationHandle; syncWatchlist: ReturnType<typeof vi.fn> } {
	const syncWatchlist = vi.fn().mockResolvedValue(result);
	const handle = {
		watchlistVersion: () => version,
		rescan: { syncWatchlist },
	} as unknown as WorkstationHandle;
	return { handle, syncWatchlist };
}

const SUMMARY: SyncResult = {
	changed: true,
	newRule: false,
	version: "v2",
	customersScanned: 3,
	newHits: 1,
	clearedHits: 0,
};

describe("runWatchlistSync", () => {
	it("returns null and does not sync when the engine has not booted", async () => {
		const { handle, syncWatchlist } = makeHandle(null);
		expect(await runWatchlistSync(handle)).toBeNull();
		expect(syncWatchlist).not.toHaveBeenCalled();
	});

	it("passes the loaded version through to syncWatchlist", async () => {
		const { handle, syncWatchlist } = makeHandle("v2", SUMMARY);
		const result = await runWatchlistSync(handle);
		expect(syncWatchlist).toHaveBeenCalledWith("v2");
		expect(result).toEqual(SUMMARY);
	});

	it("surfaces a thrown sync error to the caller", async () => {
		const { handle, syncWatchlist } = makeHandle("v2");
		syncWatchlist.mockRejectedValue(new Error("rescan failed"));
		await expect(runWatchlistSync(handle)).rejects.toThrow(/rescan failed/);
	});
});

interface UpdateHandleMocks {
	readonly handle: WorkstationHandle;
	readonly fetchPublishedVersion: ReturnType<typeof vi.fn>;
	readonly reloadWatchlist: ReturnType<typeof vi.fn>;
	readonly syncWatchlist: ReturnType<typeof vi.fn>;
}

function makeUpdateHandle(
	loadedVersion: string | null,
	publishedVersion: string,
	syncResult?: SyncResult,
): UpdateHandleMocks {
	const fetchPublishedVersion = vi.fn().mockResolvedValue(publishedVersion);
	const reloadWatchlist = vi.fn().mockResolvedValue(undefined);
	const syncWatchlist = vi.fn().mockResolvedValue(syncResult);
	let currentVersion = loadedVersion;
	const handle = {
		watchlistVersion: () => currentVersion,
		fetchPublishedVersion,
		// reload advances what the handle reports as the loaded version.
		reloadWatchlist: reloadWatchlist.mockImplementation(async () => {
			currentVersion = publishedVersion;
		}),
		rescan: { syncWatchlist },
	} as unknown as WorkstationHandle;
	return { handle, fetchPublishedVersion, reloadWatchlist, syncWatchlist };
}

describe("checkForWatchlistUpdates", () => {
	it("returns null and polls nothing when the engine has not booted", async () => {
		const m = makeUpdateHandle(null, "demo-2");
		expect(await checkForWatchlistUpdates(m.handle)).toBeNull();
		expect(m.fetchPublishedVersion).not.toHaveBeenCalled();
		expect(m.reloadWatchlist).not.toHaveBeenCalled();
	});

	it("reloads + re-screens when a NEW version is published", async () => {
		const changed: SyncResult = {
			changed: true,
			newRule: false,
			version: "demo-2",
			customersScanned: 2,
			newHits: 1,
			clearedHits: 0,
		};
		const m = makeUpdateHandle("demo-1", "demo-2", changed);
		const result = await checkForWatchlistUpdates(m.handle);
		expect(m.fetchPublishedVersion).toHaveBeenCalledTimes(1);
		// The new publish was reloaded BEFORE re-screening against demo-2.
		expect(m.reloadWatchlist).toHaveBeenCalledTimes(1);
		expect(m.syncWatchlist).toHaveBeenCalledWith("demo-2");
		expect(result).toEqual(changed);
	});

	it("does NOT reload when the published version equals the loaded version", async () => {
		const unchanged: SyncResult = {
			changed: false,
			newRule: false,
			version: "demo-1",
			customersScanned: 0,
			newHits: 0,
			clearedHits: 0,
		};
		const m = makeUpdateHandle("demo-1", "demo-1", unchanged);
		const result = await checkForWatchlistUpdates(m.handle);
		expect(m.fetchPublishedVersion).toHaveBeenCalledTimes(1);
		expect(m.reloadWatchlist).not.toHaveBeenCalled();
		// Still calls syncWatchlist with the loaded version — a no-op that yields
		// the "already current" summary when nothing drifted.
		expect(m.syncWatchlist).toHaveBeenCalledWith("demo-1");
		expect(result).toEqual(unchanged);
	});

	it("records the lists that were loaded, not the ones that were announced", async () => {
		// A device that checks one list must never be recorded as having checked
		// four, which is how a US-only check once passed for a full one.
		const m = makeUpdateHandle("US@1", "EU@2|US@2");
		m.reloadWatchlist.mockImplementation(async () => {
			vi.spyOn(m.handle, "watchlistVersion").mockReturnValue("US@2");
		});
		await checkForWatchlistUpdates(m.handle);
		expect(m.syncWatchlist).toHaveBeenCalledWith("US@2");
	});
});

describe("onRescreen", () => {
	it("tells an open page that the customers were checked again, until it leaves", async () => {
		const { handle } = makeHandle("v2");
		const listener = vi.fn();
		const stop = onRescreen(listener);
		await runWatchlistSync(handle);
		expect(listener).toHaveBeenCalledTimes(1);
		stop();
		await runWatchlistSync(handle);
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it("goes on checking until the open page has read the results", async () => {
		const { handle } = makeHandle("v2", SUMMARY);
		let read!: () => void;
		const stop = onRescreen(
			() =>
				new Promise<void>((resolve) => {
					read = resolve;
				}),
		);
		const { result } = renderHook(() => useIsChecking());
		let sync!: Promise<SyncResult | null>;
		await act(async () => {
			sync = runWatchlistSync(handle);
		});
		expect(result.current).toBe(true);
		await act(async () => {
			read();
			await sync;
		});
		expect(result.current).toBe(false);
		stop();
	});
});

describe("newsText", () => {
	it("says that the lists were updated, and what the check found", () => {
		expect(newsText(SUMMARY)).toBe(
			"The sanctions lists were updated. We checked 3 customers again and found 1 new possible match. Your decisions are still there.",
		);
	});

	it("says that names are compared more carefully now, when that is the reason", () => {
		expect(
			newsText({
				...SUMMARY,
				newRule: true,
				customersScanned: 252,
				newHits: 5,
			}),
		).toBe(
			"We now compare names more carefully. We checked 252 customers again and found 5 new possible matches. Your decisions are still there.",
		);
	});

	it("says so when nothing new was found, and when undecided matches are gone", () => {
		expect(
			newsText({
				...SUMMARY,
				customersScanned: 1,
				newHits: 0,
				clearedHits: 2,
			}),
		).toBe(
			"The sanctions lists were updated. We checked 1 customer again and found no new possible matches. 2 undecided matches no longer fit and were removed. Your decisions are still there.",
		);
	});

	it("does not talk about a check when there was nobody to check", () => {
		expect(newsText({ ...SUMMARY, customersScanned: 0 })).toBe(
			"The sanctions lists were updated.",
		);
	});
});

describe("syncSummaryText", () => {
	const nothingNew = (lists: ReadonlyArray<CatalogListInfo>): SyncResult => ({
		changed: false,
		newRule: false,
		version: stampOf(lists),
		customersScanned: 0,
		newHits: 0,
		clearedHits: 0,
	});

	it("tells somebody who asked what changed", () => {
		expect(syncSummaryText(SUMMARY, null)).toBe(newsText(SUMMARY));
	});

	// "Already current" stood right above "197 days old".
	it("dates the lists when there are no newer ones, and never calls them current", () => {
		const old = publishedLists("2026-06-19");
		expect(syncSummaryText(nothingNew(old), old)).toBe(
			"No newer lists yet. Yours are from 19 June 2026.",
		);
	});

	it("gives each list its own date when they differ", () => {
		const lists = [
			publishedList("OFAC_SDN", "2027-01-01"),
			publishedList("EU_CONSOLIDATED", "2026-12-31"),
		];
		expect(syncSummaryText(nothingNew(lists), lists)).toBe(
			"No newer lists yet. Lists updated: US (1 January 2027), EU (31 December 2026)",
		);
	});

	it("has no date to give when every list is switched off", () => {
		expect(syncSummaryText(nothingNew([]), publishedLists("2027-01-01"))).toBe(
			"No newer lists yet.",
		);
	});
});

describe("syncToAnnounce (the once-per-boot notice)", () => {
	function bootHandle(prior: string | null, result: SyncResult) {
		const syncWatchlist = vi.fn().mockResolvedValue(result);
		const handle = {
			watchlistVersion: () => "v2",
			store: { getSetting: vi.fn().mockResolvedValue(prior) },
			rescan: { syncWatchlist },
		} as unknown as WorkstationHandle;
		return { handle, syncWatchlist };
	}

	it("still syncs but announces nothing on the first-ever list load", async () => {
		const { handle, syncWatchlist } = bootHandle(null, SUMMARY);
		expect(await syncToAnnounce(handle)).toBeNull();
		expect(syncWatchlist).toHaveBeenCalledWith("v2");
	});

	it("announces a version change since the last recorded sync", async () => {
		const { handle } = bootHandle("v1", SUMMARY);
		expect(await syncToAnnounce(handle)).toEqual(SUMMARY);
	});

	it("announces it to people whom an older version of the app checked", async () => {
		// Written by the live version: the lists, without the rule for names.
		const { handle } = bootHandle(
			"EU_CONSOLIDATED@2026-12-31|OFAC_SDN@2026-12-31",
			{ ...SUMMARY, newRule: true },
		);
		expect(await syncToAnnounce(handle)).toMatchObject({ newRule: true });
	});

	it("announces nothing when the list is unchanged", async () => {
		const { handle } = bootHandle("v2", { ...SUMMARY, changed: false });
		expect(await syncToAnnounce(handle)).toBeNull();
	});

	it("announces nothing when a change re-screened no customers", async () => {
		const { handle } = bootHandle("v1", { ...SUMMARY, customersScanned: 0 });
		expect(await syncToAnnounce(handle)).toBeNull();
	});

	it("returns null before the engine has booted", async () => {
		const { handle, syncWatchlist } = bootHandle("v1", SUMMARY);
		(handle as { watchlistVersion: () => string | null }).watchlistVersion =
			() => null;
		expect(await syncToAnnounce(handle)).toBeNull();
		expect(syncWatchlist).not.toHaveBeenCalled();
	});
});

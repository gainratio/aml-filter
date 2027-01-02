/**
 * Watchlist sync orchestration (Wave 2, bidirectional auto-rescan).
 *
 * The loaded watchlist version is only known AFTER the screening engine has
 * bootstrapped. `runWatchlistSync` reads that version off the handle; if the
 * engine has not booted yet it returns null so the caller can retry once the
 * engine is ready. Otherwise it delegates to the package's idempotent
 * RescanService.syncWatchlist — a no-op when the stored version already matches.
 *
 * `checkForWatchlistUpdates` is the LIVE new-publish path the "Check for
 * updates" button drives: it polls the cheap signed manifest for the currently
 * PUBLISHED version, and if that differs from the version this tab loaded at
 * boot it RELOADS the watchlist into the running engine (re-fetch + re-verify,
 * fail-closed, over the warm embedder) BEFORE re-screening every customer
 * against the new list. This is what makes an already-open tab notice a list
 * that was published after it booted — without it the loaded version is frozen
 * for the tab's lifetime.
 */

import type { CatalogListInfo } from "@amlfilter/browser";
import {
	LAST_SYNCED_VERSION_KEY,
	type SyncResult,
} from "@amlfilter/workstation";
import { i18n } from "../i18n";
import { whileChecking } from "./checking";
import { datedNames, sharedDay } from "./coverageText";
import { type CoveredList, checkCoverage } from "./listCoverage";
import type { WorkstationHandle } from "./workstation";

/** The lists on offer; null when they could not be read. */
type Catalog = ReadonlyArray<CatalogListInfo> | null;

type RescreenListener = () => void | Promise<void>;
const rescreenListeners = new Set<RescreenListener>();

/**
 * Hear when the customers were compared with the loaded lists, whoever started
 * it, so an open page never goes on showing the result of an older check. The
 * check counts as running until the page has read the results, so it returns the
 * promise of that, and reports its own errors. Returns the unsubscribe function.
 */
export function onRescreen(listener: RescreenListener): () => void {
	rescreenListeners.add(listener);
	return () => {
		rescreenListeners.delete(listener);
	};
}

/**
 * Run a check, of one customer or of many. It counts as running until every open
 * page has read the results, so no page asks for a check that was just made.
 */
export function checkForAllPages<T>(check: () => Promise<T>): Promise<T> {
	return whileChecking(async () => {
		const result = await check();
		await Promise.all([...rescreenListeners].map((listener) => listener()));
		return result;
	});
}

/**
 * Sync the in-tab KYC records against the currently-loaded watchlist version.
 * Returns null when the engine has not booted yet (no version to sync against);
 * otherwise the SyncResult (changed:false when already current).
 */
export async function runWatchlistSync(
	handle: WorkstationHandle,
): Promise<SyncResult | null> {
	const version = handle.watchlistVersion();
	if (version === null) {
		return null;
	}
	return checkForAllPages(() => handle.rescan.syncWatchlist(version));
}

/** Did this sync re-screen somebody because the lists, or the way names are
 * compared, changed? Nothing else deserves a notice nobody asked for. */
export function isNews(result: SyncResult | null): boolean {
	return result?.changed === true && result.customersScanned > 0;
}

/**
 * The once-per-boot sync, reduced to what deserves a "checked again" notice.
 * The sync always runs; the result is returned only when it is news since a
 * PREVIOUSLY RECORDED sync, also one that an older version of the app recorded.
 * The first list load on a device has no prior version: its re-screen is a
 * baseline (it re-checks the customer being onboarded right now), not an update,
 * so it stays silent and the onboarding alert is the one event on screen.
 */
export async function syncToAnnounce(
	handle: WorkstationHandle,
): Promise<SyncResult | null> {
	if (handle.watchlistVersion() === null) {
		return null;
	}
	const prior = await handle.store.getSetting(LAST_SYNCED_VERSION_KEY);
	const result = await runWatchlistSync(handle);
	return prior !== null && isNews(result) ? result : null;
}

/**
 * Poll for a new watchlist publish and, if one is found, reload it into the
 * running engine and re-screen every customer against it. Returns null when the
 * engine has not booted yet (nothing loaded to compare against). When the
 * published version matches the loaded one, no reload happens and the
 * (idempotent) sync against the loaded version yields the "no newer lists"
 * summary.
 */
export async function checkForWatchlistUpdates(
	handle: WorkstationHandle,
): Promise<SyncResult | null> {
	const loaded = handle.watchlistVersion();
	if (loaded === null) {
		return null;
	}
	const published = await handle.fetchPublishedVersion();
	if (published !== loaded) {
		// A new list went live after this tab booted: swap it into the engine
		// (fail-closed verify) so the re-screen runs against the new entities.
		await handle.reloadWatchlist();
	}
	// Recorded is what was loaded, never what was announced: a check may only
	// speak for the lists it really went through.
	return runWatchlistSync(handle);
}

/**
 * One re-screen, one banner. RescanService collapses concurrent syncWatchlist
 * calls into one in-flight run, so the gate's background sync and a "Check for
 * updates" click can receive the SAME result object. The click is the user's
 * own question, so it always reports; the background banner for that same run
 * stays silent (or steps aside if it is already up).
 */
const reportedToUser = new WeakSet<SyncResult>();
const userReportListeners = new Set<(result: SyncResult) => void>();

/** Report a sync the user asked for; returns the summary line to show. */
export function reportUserSync(result: SyncResult, catalog: Catalog): string {
	reportedToUser.add(result);
	for (const listener of userReportListeners) {
		listener(result);
	}
	return syncSummaryText(result, catalog);
}

/** True when the user's own check already reported this exact sync run. */
export function wasReportedToUser(result: SyncResult): boolean {
	return reportedToUser.has(result);
}

/** Subscribe to user-reported syncs; returns the unsubscribe function. */
export function onUserSyncReport(
	listener: (result: SyncResult) => void,
): () => void {
	userReportListeners.add(listener);
	return () => {
		userReportListeners.delete(listener);
	};
}

/** "Yours are from 1 January 2027.", or each list with its own date. */
function datesText(lists: ReadonlyArray<CoveredList>): string {
	const date = sharedDay(lists);
	return date === null
		? i18n.t("common:coverage.listDates", { dates: datedNames(lists, i18n.t) })
		: i18n.t("common:sync.yours", { date });
}

function noneNewerText(version: string, catalog: Catalog): string {
	const { searched } = checkCoverage(version, catalog);
	const dates = searched.length === 0 ? [] : [datesText(searched)];
	return [i18n.t("common:sync.noneNewer"), ...dates].join(" ");
}

/** What changed, and what the check after it found, in plain sentences. */
export function newsText(result: SyncResult): string {
	const { newRule, customersScanned, newHits, clearedHits } = result;
	const t = i18n.getFixedT(null, "common", "sync");
	const why = t(newRule ? "newRule" : "newLists");
	if (customersScanned === 0) return why;
	const found = t("found", { count: newHits });
	return [
		why,
		t("checkedAgain", { count: customersScanned, found }),
		...(clearedHits > 0 ? [t("cleared", { count: clearedHits })] : []),
		t("decisionsStay"),
	].join(" ");
}

/** The answer to somebody who asked for newer lists. */
export function syncSummaryText(result: SyncResult, catalog: Catalog): string {
	return result.changed
		? newsText(result)
		: noneNewerText(result.version, catalog);
}

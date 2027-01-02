// RescanService — the bidirectional auto-rescan tier. When the signed watchlist
// bundle advances to a new version, every existing customer is re-screened
// against it: brand-new hits surface as PENDING, hits that no longer match are
// cleared, and a still-matching hit keeps whatever disposition a reviewer
// already gave it (replaceMatches carries the audit trail forward). A re-screen
// speaks only for the lists it searched: a hit from any other list stays. The
// screen + tiering path is the SAME one onboarding uses (tierMatch), so a
// re-screen and an onboard tier identically. Every customer is marked as soon as
// their own screen is stored, so a check that is cut short goes on where it stopped.

import { NotFoundError } from "./errors";
import { type NameScreener, recordProof } from "./onboarding";
import { readProof, sealProof } from "./proof";
import { loadScreeningConfig, resolveThreshold } from "./screening_config";
import { canonicalProfile, tierMatch } from "./tier_match";
import {
	type CustomerRow,
	NO_LIMIT,
	type ReviewRow,
	type WorkstationStore,
} from "./types";

/** The settings key under which the last fully-synced watchlist version lives. */
export const LAST_SYNCED_VERSION_KEY = "last_synced_watchlist_version";

export interface RescanSummary {
	readonly customersScanned: number;
	readonly newHits: number;
	readonly clearedHits: number;
}

export interface SyncResult extends RescanSummary {
	/** false => the watchlist was unchanged; only stale customers (if any) were re-screened. */
	readonly changed: boolean;
	/** Everybody was due because the rule for names changed, not only the lists. */
	readonly newRule: boolean;
	/** The version now recorded as last-synced. */
	readonly version: string;
}

/** What one customer's screen changed on record. */
interface CheckedCustomer {
	readonly rows: ReadonlyArray<ReviewRow>;
	readonly newHits: number;
	readonly clearedHits: number;
}

export class RescanService {
	readonly #store: WorkstationStore;
	readonly #screener: NameScreener;
	/** Dedupes concurrent syncWatchlist so one rescan runs, not N. */
	#syncInFlight: Promise<SyncResult> | null = null;
	/** Per-customer in-flight screen+replace, so overlaps share one write. */
	readonly #screenInFlight = new Map<string, Promise<CheckedCustomer>>();

	public constructor(store: WorkstationStore, screener: NameScreener) {
		this.#store = store;
		this.#screener = screener;
	}

	/** Re-screen one customer and replace their matches on the searched lists. */
	public async screenCustomer(
		customerId: string,
	): Promise<ReadonlyArray<ReviewRow>> {
		const customer = await this.#store.getCustomer(customerId);
		if (customer === null) {
			throw new NotFoundError(`customer ${customerId} not found`);
		}
		return (await this.#guardedReplaceFor(customer)).rows;
	}

	/** Re-screen every customer; summarize new and cleared hits across all. */
	public async rescanAll(): Promise<RescanSummary> {
		return this.#rescanEach(await this.#store.listCustomers());
	}

	/** Re-screen the given customers; summarize new and cleared hits. */
	async #rescanEach(
		customers: ReadonlyArray<CustomerRow>,
	): Promise<RescanSummary> {
		let newHits = 0;
		let clearedHits = 0;
		for (const customer of customers) {
			const checked = await this.#guardedReplaceFor(customer);
			newHits += checked.newHits;
			clearedHits += checked.clearedHits;
		}
		return { customersScanned: customers.length, newHits, clearedHits };
	}

	/**
	 * Screen every customer who is not proven against `currentVersion`, and record
	 * that version once all of them are. Concurrent calls share one in-flight run,
	 * so nobody is screened twice.
	 */
	public syncWatchlist(currentVersion: string): Promise<SyncResult> {
		if (this.#syncInFlight !== null) {
			return this.#syncInFlight;
		}
		const run = this.#syncWatchlist(currentVersion).finally(() => {
			this.#syncInFlight = null;
		});
		this.#syncInFlight = run;
		return run;
	}

	async #syncWatchlist(currentVersion: string): Promise<SyncResult> {
		const recorded = await this.#store.getSetting(LAST_SYNCED_VERSION_KEY);
		const lastSynced = readProof(recorded);
		const changed = lastSynced !== currentVersion;
		const summary = await this.#screenStale(currentVersion);
		if (changed) {
			await this.#store.setSetting(
				LAST_SYNCED_VERSION_KEY,
				sealProof(currentVersion),
			);
		}
		return {
			changed,
			newRule: recorded !== null && lastSynced === null,
			version: currentVersion,
			...summary,
		};
	}

	/**
	 * Re-screen every customer without proof against `currentVersion`: never
	 * screened (null), screened under other lists, or edited since. A missing
	 * proof is STALE, never current — so a failed import screen is forced through
	 * again on the next sync instead of reading clear.
	 */
	async #screenStale(currentVersion: string): Promise<RescanSummary> {
		const customers = await this.#store.listCustomers();
		return this.#rescanEach(
			customers.filter(
				(customer) => customer.screened_list_version !== currentVersion,
			),
		);
	}

	/**
	 * Per-customer in-flight guard: an overlapping screen for the same customer
	 * shares one screen+replace, so a stale result can never clobber a fresh one.
	 */
	#guardedReplaceFor(customer: CustomerRow): Promise<CheckedCustomer> {
		const id = customer.customer_id;
		const pending = this.#screenInFlight.get(id);
		if (pending !== undefined) {
			return pending;
		}
		const run = this.#replaceFor(customer).finally(() => {
			this.#screenInFlight.delete(id);
		});
		this.#screenInFlight.set(id, run);
		return run;
	}

	async #replaceFor(customer: CustomerRow): Promise<CheckedCustomer> {
		// Same resolved-sensitivity contract as onboarding: one threshold drives
		// both the screen floor and the tier floor; default = balanced (0.65).
		const config = await loadScreeningConfig(this.#store);
		const threshold = resolveThreshold(config.sensitivity, config.overrides);
		const before = await this.#store.listReviewMatches({
			customerId: customer.customer_id,
			limit: NO_LIMIT,
		});
		const response = await this.#screener.screen({
			name: customer.name,
			country: customer.country,
			dob: customer.dob,
			threshold,
			decided: before
				.filter((row) => row.resolution_status !== "PENDING")
				.map((row) => row.ofac_entity_id),
		});
		const profile = canonicalProfile(customer.name, customer.country);
		const tiered = response.matches.map((match) =>
			tierMatch(match, profile, threshold),
		);
		const rows = await this.#store.replaceMatches(
			customer.customer_id,
			tiered,
			Object.keys(response.lists_searched),
		);
		await recordProof(this.#store, customer, response);
		return {
			rows,
			newHits: countMissing(rows, before),
			// A match that only made room for a closer one is not cleared: it comes
			// back once that one is decided.
			clearedHits: Math.max(0, countMissing(before, rows) - response.left_out),
		};
	}
}

/** How many of these matches are not among the others. */
function countMissing(
	rows: ReadonlyArray<ReviewRow>,
	others: ReadonlyArray<ReviewRow>,
): number {
	const known = new Set(others.map((row) => row.ofac_entity_id));
	return rows.filter((row) => !known.has(row.ofac_entity_id)).length;
}

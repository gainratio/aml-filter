// RescanService — the bidirectional auto-rescan tier. When the signed watchlist
// bundle advances to a new version, every existing customer is checked against
// it: brand-new matches surface as PENDING, matches nobody decided about go when
// they are no longer found, and whatever somebody decided stays. The store keeps
// those rules (storeCheck); this file decides who is checked and when. Every
// customer is marked as soon as their own check is stored, so a run that is cut
// short goes on where it stopped.

import { checkCustomer, type NameScreener } from "./check";
import { readProof, sealProof } from "./proof";
import type { CheckOutcome, CustomerRow, WorkstationStore } from "./types";

/** The settings key under which the last fully-synced watchlist version lives. */
export const LAST_SYNCED_VERSION_KEY = "last_synced_watchlist_version";

/** What a run changed. Only results that were kept count. */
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

export class RescanService {
	readonly #store: WorkstationStore;
	readonly #screener: NameScreener;
	/** Dedupes concurrent syncWatchlist so one rescan runs, not N. */
	#syncInFlight: Promise<SyncResult> | null = null;

	public constructor(store: WorkstationStore, screener: NameScreener) {
		this.#store = store;
		this.#screener = screener;
	}

	/** Check one customer as they are right now; null when they were deleted. */
	public async screenCustomer(
		customerId: string,
	): Promise<CheckOutcome | null> {
		const customer = await this.#store.getCustomer(customerId);
		return customer === null
			? null
			: checkCustomer(this.#store, this.#screener, customer);
	}

	/** Re-screen every customer; summarize new and cleared hits across all. */
	public async rescanAll(): Promise<RescanSummary> {
		return this.#rescanEach(await this.#store.listCustomers());
	}

	/** Check these customers in turn. A run takes minutes and people go on working,
	 * so each customer is read again when their turn comes. */
	async #rescanEach(
		customers: ReadonlyArray<CustomerRow>,
	): Promise<RescanSummary> {
		let customersScanned = 0;
		let newHits = 0;
		let clearedHits = 0;
		for (const { customer_id } of customers) {
			const outcome = await this.screenCustomer(customer_id);
			if (outcome === null || !outcome.stored) continue;
			customersScanned += 1;
			newHits += outcome.newHits;
			clearedHits += outcome.clearedHits;
		}
		return { customersScanned, newHits, clearedHits };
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
}

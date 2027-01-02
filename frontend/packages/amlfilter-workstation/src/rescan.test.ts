import type { Match, ScreenQuery, ScreenResponse } from "@amlfilter/browser";
import { EMPTY_IDENTIFIERS } from "@amlfilter/browser";
import { describe, expect, it, vi } from "vitest";
import type { NameScreener } from "./onboarding";
import { sealProof } from "./proof";
import { LAST_SYNCED_VERSION_KEY, RescanService } from "./rescan";
import { tierMatch } from "./tier_match";
import type {
	CreateCustomerPayload,
	CustomerPatch,
	CustomerRow,
	MatchEvent,
	ReviewFilters,
	ReviewRow,
	TieredMatch,
	WorkstationStore,
} from "./types";

function makeMatch(overrides: Partial<Match> = {}): Match {
	return {
		entity_id: "DEMO_SDN:0001",
		score: 0.95,
		entity_type: "PERSON",
		risk_category: "SANCTION",
		source_list: "DEMO_SDN",
		list_version: "2026-05-01",
		primary_name: "Ivan Fakovich",
		aliases: [],
		countries: ["RU"],
		nationalities: [],
		dob: [],
		addresses: [],
		identifiers: EMPTY_IDENTIFIERS,
		reasons: [],
		explanation: "Match due to: strong vector similarity",
		...overrides,
	};
}

// A faithful in-memory WorkstationStore: it really stores customers, matches
// (keyed per customer by ofac_entity_id), and settings, and its replaceMatches
// mirrors the operations.ts semantics (only the searched lists, and whatever a
// person decided stays).
class FakeStore implements WorkstationStore {
	readonly customers: CustomerRow[] = [];
	readonly matches = new Map<string, Map<string, ReviewRow>>();
	readonly settings = new Map<string, string>();
	#seq = 0;

	open(): Promise<number> {
		return Promise.resolve(1);
	}

	seedCustomer(row: CustomerRow): void {
		this.customers.push(row);
		this.matches.set(row.customer_id, new Map());
	}

	createCustomer(_payload: CreateCustomerPayload): Promise<CustomerRow> {
		throw new Error("not used");
	}

	listCustomers(): Promise<ReadonlyArray<CustomerRow>> {
		return Promise.resolve([...this.customers]);
	}

	getCustomer(customerId: string): Promise<CustomerRow | null> {
		return Promise.resolve(
			this.customers.find((c) => c.customer_id === customerId) ?? null,
		);
	}

	updateCustomer(_id: string, _patch: CustomerPatch): Promise<CustomerRow> {
		throw new Error("not used");
	}

	deleteCustomer(_id: string): Promise<void> {
		throw new Error("not used");
	}

	recordMatches(
		customerId: string,
		matches: ReadonlyArray<TieredMatch>,
	): Promise<ReadonlyArray<ReviewRow>> {
		const bucket = this.#bucket(customerId);
		for (const m of matches) {
			bucket.set(m.ofac_entity_id, this.#toRow(customerId, m, "PENDING"));
		}
		return Promise.resolve([...bucket.values()]);
	}

	replaceMatches(
		customerId: string,
		matches: ReadonlyArray<TieredMatch>,
		searchedLists: ReadonlyArray<string>,
	): Promise<ReadonlyArray<ReviewRow>> {
		const prior = this.#bucket(customerId);
		const next = new Map(
			[...prior].filter(
				([, row]) =>
					row.resolution_status !== "PENDING" ||
					!searchedLists.includes(row.source_list),
			),
		);
		for (const m of matches) {
			const before = prior.get(m.ofac_entity_id);
			const status = before?.resolution_status ?? "PENDING";
			const row = this.#toRow(customerId, m, status);
			next.set(m.ofac_entity_id, {
				...row,
				reviewer_id: before?.reviewer_id ?? null,
				review_notes: before?.review_notes ?? null,
			});
		}
		this.matches.set(customerId, next);
		return Promise.resolve([...next.values()]);
	}

	markScreened(
		customerId: string,
		listVersion: string,
		leftOut: number,
	): Promise<CustomerRow> {
		const index = this.customers.findIndex((c) => c.customer_id === customerId);
		const before = this.customers[index];
		if (before === undefined)
			throw new Error(`customer ${customerId} not found`);
		const after = {
			...before,
			screened_at: "2026-06-19T00:00:01.000Z",
			screened_list_version: listVersion,
			matches_left_out: leftOut,
		};
		this.customers[index] = after;
		return Promise.resolve(after);
	}

	listReviewMatches({
		customerId,
	}: ReviewFilters): Promise<ReadonlyArray<ReviewRow>> {
		const all = [...this.matches.values()].flatMap((rows) => [
			...rows.values(),
		]);
		return Promise.resolve(
			all.filter(
				(r) => customerId === undefined || r.customer_id === customerId,
			),
		);
	}

	countReviewMatches(): Promise<number> {
		throw new Error("not used");
	}

	/** Seed a match that a person already looked at. */
	decide(
		customerId: string,
		match: TieredMatch,
		status: ReviewRow["resolution_status"],
	): void {
		this.#bucket(customerId).set(
			match.ofac_entity_id,
			this.#toRow(customerId, match, status),
		);
	}

	resolveMatch(): Promise<ReviewRow> {
		throw new Error("not used");
	}

	getMatchEvents(_matchId: string): Promise<ReadonlyArray<MatchEvent>> {
		throw new Error("not used");
	}

	getSetting(key: string): Promise<string | null> {
		return Promise.resolve(this.settings.get(key) ?? null);
	}

	setSetting(key: string, value: string): Promise<void> {
		this.settings.set(key, value);
		return Promise.resolve();
	}

	#bucket(customerId: string): Map<string, ReviewRow> {
		const bucket = this.matches.get(customerId);
		if (bucket === undefined) {
			throw new Error(`customer ${customerId} not found`);
		}
		return bucket;
	}

	#toRow(
		customerId: string,
		m: TieredMatch,
		status: ReviewRow["resolution_status"],
	): ReviewRow {
		this.#seq += 1;
		const customer = this.customers.find((c) => c.customer_id === customerId);
		return {
			match_id: `m-${this.#seq}`,
			ofac_entity_id: m.ofac_entity_id,
			tier: m.tier,
			match_score: m.score,
			resolution_status: status,
			reviewer_id: null,
			review_notes: null,
			detected_at: "2026-06-19T00:00:00.000Z",
			customer_id: customerId,
			customer_reference: customer?.customer_reference ?? "R",
			customer_name: customer?.name ?? "Ann",
			sanctioned_name: m.sanctioned_name,
			source_list: m.source_list,
			list_version: m.list_version,
			reasons: m.reasons,
			explanation: m.explanation,
			review_state: "CURRENT",
			named_as: m.named_as,
		};
	}
}

function customerRow(
	id: string,
	name: string,
	dob: string | null = null,
	screenedListVersion: string | null = null,
): CustomerRow {
	return {
		customer_id: id,
		customer_reference: `REF-${id}`,
		name,
		country: "RU",
		dob,
		onboarding_status: "PENDING_REVIEW",
		kyc_risk_rating: null,
		id_documents: [],
		onboarded_by: "local",
		screened_at: screenedListVersion === null ? null : "2026-06-19T00:00:01Z",
		screened_list_version: screenedListVersion,
		matches_left_out: 0,
		created_at: "2026-06-19T00:00:00.000Z",
		updated_at: "2026-06-19T00:00:00.000Z",
	};
}

function screenerFor(
	byName: Record<string, ReadonlyArray<Match>>,
	listsSearched: ScreenResponse["lists_searched"] = { DEMO_SDN: "v1" },
	leftOut = 0,
): NameScreener {
	return {
		screen: vi.fn(
			async (query: ScreenQuery): Promise<ScreenResponse> => ({
				request_id: "req",
				matches: [...(byName[query.name] ?? [])],
				left_out: leftOut,
				list_versions_used: {},
				lists_searched: listsSearched,
				execution_time_ms: 1,
			}),
		),
	};
}

// A screener whose every screen() call parks on a shared, manually-released
// gate. This holds open the async window between screen() and replaceMatches()
// so concurrent callers genuinely overlap — the only way to observe the race.
function gatedScreenerFor(byName: Record<string, ReadonlyArray<Match>>): {
	readonly screener: NameScreener;
	release(): void;
} {
	let open!: () => void;
	const gate = new Promise<void>((resolve) => {
		open = resolve;
	});
	const screener: NameScreener = {
		screen: vi.fn(async (query: ScreenQuery): Promise<ScreenResponse> => {
			await gate;
			return {
				request_id: "req",
				matches: [...(byName[query.name] ?? [])],
				left_out: 0,
				list_versions_used: {},
				lists_searched: { DEMO_SDN: "v1" },
				execution_time_ms: 1,
			};
		}),
	};
	return { screener, release: open };
}

describe("RescanService.syncWatchlist", () => {
	it("does NOT re-screen when the stored version equals the current version", async () => {
		const store = new FakeStore();
		// Proven against v1: an unchanged version has nothing to re-screen.
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich", null, "v1"));
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof("v1"));
		const screener = screenerFor({ "Ivan Fakovich": [makeMatch()] });
		const service = new RescanService(store, screener);

		const result = await service.syncWatchlist("v1");

		expect(result.changed).toBe(false);
		expect(result.version).toBe("v1");
		expect(result.customersScanned).toBe(0);
		expect(screener.screen).not.toHaveBeenCalled();
	});

	it("an unchanged version still forces a re-screen of every STALE customer (null or other-version proof)", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("never", "Never Screened", null, null));
		store.seedCustomer(customerRow("old", "Old Lists", null, "DEMO_SDN@v0"));
		store.seedCustomer(customerRow("ok", "Proven Now", null, "DEMO_SDN@v1"));
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof("DEMO_SDN@v1"));
		const screener = screenerFor({});
		const service = new RescanService(store, screener);

		const result = await service.syncWatchlist("DEMO_SDN@v1");

		expect(result.changed).toBe(false);
		expect(result.customersScanned).toBe(2);
		const screened = vi
			.mocked(screener.screen)
			.mock.calls.map(([query]) => query.name)
			.sort();
		expect(screened).toEqual(["Never Screened", "Old Lists"]);
		expect((await store.getCustomer("never"))?.screened_list_version).toBe(
			"DEMO_SDN@v1",
		);
	});

	it("re-screens every customer and persists the new version when it changed", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich"));
		store.seedCustomer(customerRow("c-2", "Anna Other"));
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof("v1"));
		const screener = screenerFor({ "Ivan Fakovich": [makeMatch()] });
		const service = new RescanService(store, screener);

		const result = await service.syncWatchlist("v2");

		expect(result.changed).toBe(true);
		expect(result.version).toBe("v2");
		expect(result.customersScanned).toBe(2);
		expect(screener.screen).toHaveBeenCalledTimes(2);
		expect(await store.getSetting(LAST_SYNCED_VERSION_KEY)).toBe(
			sealProof("v2"),
		);
	});

	it("two concurrent syncWatchlist calls run rescanAll only once", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich"));
		store.seedCustomer(customerRow("c-2", "Anna Other"));
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof("v1"));
		const { screener, release } = gatedScreenerFor({
			"Ivan Fakovich": [makeMatch()],
		});
		const service = new RescanService(store, screener);

		// Fire both BEFORE either can finish — both straddle the version guard.
		const first = service.syncWatchlist("v2");
		const second = service.syncWatchlist("v2");
		release();
		const [a, b] = await Promise.all([first, second]);

		// One shared rescan over the 2 customers => 2 screens, not 4.
		expect(screener.screen).toHaveBeenCalledTimes(2);
		expect(a.changed).toBe(true);
		expect(b.changed).toBe(true);
		expect(a.customersScanned).toBe(2);
		expect(b.customersScanned).toBe(2);
		expect(await store.getSetting(LAST_SYNCED_VERSION_KEY)).toBe(
			sealProof("v2"),
		);
	});

	it("counts a newly-appearing match as a new hit", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich"));
		// No prior matches; the rescan surfaces one => one new hit.
		const screener = screenerFor({ "Ivan Fakovich": [makeMatch()] });
		const service = new RescanService(store, screener);

		const result = await service.syncWatchlist("v1");

		expect(result.newHits).toBe(1);
		expect(result.clearedHits).toBe(0);
	});

	it("counts a vanished prior match as a cleared hit", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich"));
		await store.recordMatches("c-1", [
			tierMatch(
				makeMatch({ entity_id: "stale" }),
				{ name_canonical: "ivan fakovich", country: "RU" },
				0.65,
			),
		]);
		// The new watchlist no longer matches this customer at all.
		const screener = screenerFor({ "Ivan Fakovich": [] });
		const service = new RescanService(store, screener);

		const result = await service.syncWatchlist("v2");

		expect(result.clearedHits).toBe(1);
		expect(result.newHits).toBe(0);
		expect(await store.listReviewMatches({})).toHaveLength(0);
	});
});

describe("RescanService — positive proof of screening", () => {
	it("records exactly the lists the search went through", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Anna Clean"));
		const service = new RescanService(
			store,
			screenerFor({}, { UN_CONSOLIDATED: "v3", OFAC_SDN: "v9" }),
		);

		await service.screenCustomer("c-1");

		const row = await store.getCustomer("c-1");
		expect(row?.screened_list_version).toBe("OFAC_SDN@v9|UN_CONSOLIDATED@v3");
	});

	it("a re-check with fewer lists keeps the alert from a list it did not search", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Boris Vymyshlyenny"));
		const euHit = makeMatch({
			entity_id: "EU:1",
			source_list: "EU_CONSOLIDATED",
		});
		await new RescanService(
			store,
			screenerFor(
				{ "Boris Vymyshlyenny": [euHit] },
				{ EU_CONSOLIDATED: "v1", OFAC_SDN: "v1" },
			),
		).syncWatchlist("EU_CONSOLIDATED@v1|OFAC_SDN@v1");

		const usOnly = await new RescanService(
			store,
			screenerFor({}, { OFAC_SDN: "v2" }),
		).syncWatchlist("OFAC_SDN@v2");

		expect(usOnly).toMatchObject({ newHits: 0, clearedHits: 0 });
		expect(
			(await store.listReviewMatches({})).map((row) => row.ofac_entity_id),
		).toEqual(["EU:1"]);
		// And the row says what the last check really covered.
		expect((await store.getCustomer("c-1"))?.screened_list_version).toBe(
			"OFAC_SDN@v2",
		);
	});

	it("a screen that throws leaves the customer unproven", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Anna Clean"));
		const service = new RescanService(store, {
			screen: vi.fn().mockRejectedValue(new Error("engine died")),
		});

		await expect(service.rescanAll()).rejects.toThrow("engine died");

		expect((await store.getCustomer("c-1"))?.screened_list_version).toBeNull();
	});

	it("marks only after the matches are stored: a failed write leaves the customer unproven", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Anna Clean"));
		vi.spyOn(store, "replaceMatches").mockRejectedValue(new Error("disk full"));
		const service = new RescanService(store, screenerFor({}));

		await expect(service.screenCustomer("c-1")).rejects.toThrow("disk full");

		expect((await store.getCustomer("c-1"))?.screened_list_version).toBeNull();
	});

	it("a check that searched no list proves nothing, so the last real check stays on record", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Anna Clean", null, "OFAC_SDN@v9"));
		const service = new RescanService(store, screenerFor({}, {}));

		await service.screenCustomer("c-1");

		expect((await store.getCustomer("c-1"))?.screened_list_version).toBe(
			"OFAC_SDN@v9",
		);
	});
});

describe("RescanService.syncWatchlist — when a check counts", () => {
	const LISTS = "DEMO_SDN@v1";

	it("goes on where an interrupted check stopped, instead of starting over", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich"));
		store.seedCustomer(customerRow("c-2", "Anna Other"));
		const whole = screenerFor({});
		const interrupted: NameScreener = {
			screen: (query) =>
				query.name === "Anna Other"
					? Promise.reject(new Error("tab closed"))
					: whole.screen(query),
		};
		await expect(
			new RescanService(store, interrupted).syncWatchlist(LISTS),
		).rejects.toThrow("tab closed");

		const rest = await new RescanService(store, whole).syncWatchlist(LISTS);

		expect(rest).toMatchObject({ changed: true, customersScanned: 1 });
	});

	it("checks everybody again after an older rule for names, says so, and does it once", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Nicolas Maduro"));
		// An older version of the app wrote down the lists and no rule.
		await store.setSetting(LAST_SYNCED_VERSION_KEY, LISTS);
		const service = new RescanService(store, screenerFor({}));

		expect(await service.syncWatchlist(LISTS)).toMatchObject({
			changed: true,
			newRule: true,
			customersScanned: 1,
		});
		expect(await service.syncWatchlist(LISTS)).toMatchObject({
			changed: false,
			newRule: false,
			customersScanned: 0,
		});
	});

	it("does not speak of a new rule when only the lists changed, or on a first start", async () => {
		const store = new FakeStore();
		const service = new RescanService(store, screenerFor({}));

		const first = await service.syncWatchlist(LISTS);
		const newLists = await service.syncWatchlist("DEMO_SDN@v2");

		expect([first, newLists]).toMatchObject([
			{ changed: true, newRule: false },
			{ changed: true, newRule: false },
		]);
	});
});

describe("RescanService — more matches than one check shows", () => {
	const PROFILE = { name_canonical: "mohammad ali", country: "RU" };

	function seeded(
		statuses: Readonly<Record<string, ReviewRow["resolution_status"]>>,
	): FakeStore {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Mohammad Ali"));
		for (const [entity_id, status] of Object.entries(statuses)) {
			store.decide(
				"c-1",
				tierMatch(makeMatch({ entity_id }), PROFILE, 0.65),
				status,
			);
		}
		return store;
	}

	it("tells the engine what a person already decided, so the next ones move up", async () => {
		const store = seeded({
			confirmed: "TRUE_POSITIVE",
			dismissed: "FALSE_POSITIVE",
			closed: "RESOLVED",
			undecided: "PENDING",
		});
		const screener = screenerFor({});

		await new RescanService(store, screener).screenCustomer("c-1");

		expect(vi.mocked(screener.screen).mock.calls[0]?.[0].decided).toEqual([
			"confirmed",
			"dismissed",
			"closed",
		]);
	});

	it("keeps on record how many matches the check left out", async () => {
		const store = seeded({});
		const screener = screenerFor(
			{ "Mohammad Ali": [makeMatch()] },
			{ DEMO_SDN: "v1" },
			25,
		);

		await new RescanService(store, screener).screenCustomer("c-1");

		expect((await store.getCustomer("c-1"))?.matches_left_out).toBe(25);
	});

	it("does not call a match cleared that only made room for a closer one", async () => {
		const store = seeded({ "made-room": "PENDING", "off-the-list": "PENDING" });
		const screener = screenerFor(
			{ "Mohammad Ali": [makeMatch({ entity_id: "closer" })] },
			{ DEMO_SDN: "v1" },
			1,
		);

		const summary = await new RescanService(store, screener).rescanAll();

		expect(summary).toMatchObject({ newHits: 1, clearedHits: 1 });
	});
});

describe("RescanService.screenCustomer", () => {
	it("replaces only the target customer's matches", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich"));
		store.seedCustomer(customerRow("c-2", "Anna Other"));
		await store.recordMatches("c-2", [
			tierMatch(
				makeMatch({ entity_id: "other" }),
				{ name_canonical: "ivan fakovich", country: "RU" },
				0.65,
			),
		]);
		const screener = screenerFor({
			"Ivan Fakovich": [makeMatch({ entity_id: "new-one" })],
		});
		const service = new RescanService(store, screener);

		const rows = await service.screenCustomer("c-1");

		expect(rows.map((r) => r.ofac_entity_id)).toEqual(["new-one"]);
		// c-2 untouched.
		const c2 = await store.listReviewMatches({});
		expect(c2.filter((r) => r.customer_id === "c-2")).toHaveLength(1);
	});

	it("concurrent screenCustomer for the same customer collapses to one screen", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich"));
		const { screener, release } = gatedScreenerFor({
			"Ivan Fakovich": [makeMatch({ entity_id: "new-one" })],
		});
		const service = new RescanService(store, screener);

		// Both calls overlap inside the screen() gate for the SAME customer.
		const first = service.screenCustomer("c-1");
		const second = service.screenCustomer("c-1");
		release();
		const [rowsA, rowsB] = await Promise.all([first, second]);

		expect(screener.screen).toHaveBeenCalledTimes(1);
		expect(rowsA.map((r) => r.ofac_entity_id)).toEqual(["new-one"]);
		expect(rowsB).toEqual(rowsA);
	});

	it("throws for an unknown customer", async () => {
		const store = new FakeStore();
		const service = new RescanService(store, screenerFor({}));
		await expect(service.screenCustomer("nope")).rejects.toThrow(/nope/);
	});

	it("passes the stored customer's dob into the screen call", async () => {
		const store = new FakeStore();
		store.seedCustomer(customerRow("c-1", "Ivan Fakovich", "1975-03-02"));
		const screener = screenerFor({ "Ivan Fakovich": [] });
		const service = new RescanService(store, screener);

		await service.screenCustomer("c-1");

		expect(screener.screen).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "Ivan Fakovich",
				country: "RU",
				dob: "1975-03-02",
			}),
		);
	});
});

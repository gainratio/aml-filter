import type { Match, ScreenQuery, ScreenResponse } from "@amlfilter/browser";
import { EMPTY_IDENTIFIERS } from "@amlfilter/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NameScreener } from "./check";
import { sealProof } from "./proof";
import { LAST_SYNCED_VERSION_KEY, RescanService } from "./rescan";
import { saveScreeningConfig } from "./screening_config";
import { memoryStore } from "./test/memoryStore";
import type { CustomerRow, ReviewRow, WorkstationStore } from "./types";

type Lists = ScreenResponse["lists_searched"];
type Found = Readonly<Record<string, ReadonlyArray<Match>>>;

const LISTS: Lists = { DEMO_SDN: "v1" };
/** The stamp a check against LISTS leaves on a customer. */
const LISTS_STAMP = "DEMO_SDN@v1";

let store: WorkstationStore;

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ["Date"] });
	store = await memoryStore();
});

afterEach(() => {
	vi.useRealTimers();
});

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

/** A search of `lists` that finds `found` under those names, and nothing else. */
function screenerFor(
	found: Found,
	lists: Lists = LISTS,
	leftOut = 0,
): NameScreener {
	return {
		screen: vi.fn(async (query: ScreenQuery): Promise<ScreenResponse> => {
			return {
				request_id: "req",
				matches: [...(found[query.name] ?? [])],
				left_out: leftOut,
				list_versions_used: {},
				lists_searched: lists,
				execution_time_ms: 1,
			};
		}),
	};
}

/** The same, but something happens on the page while `name` is being searched
 * for the first time. */
function screenerDuring(
	name: string,
	meanwhile: () => unknown,
	found: Found = {},
	lists: Lists = LISTS,
): NameScreener {
	const search = screenerFor(found, lists);
	let pending: (() => unknown) | null = meanwhile;
	return {
		screen: vi.fn(async (query: ScreenQuery): Promise<ScreenResponse> => {
			if (query.name === name && pending !== null) {
				const happen = pending;
				pending = null;
				await happen();
			}
			return search.screen(query);
		}),
	};
}

const searchedNames = (screener: NameScreener): ReadonlyArray<string> =>
	vi.mocked(screener.screen).mock.calls.map(([query]) => query.name);

/** Each customer is added a second after the one before, and a run checks the
 * newest first. */
async function addCustomer(name: string, dob?: string): Promise<string> {
	vi.advanceTimersByTime(1_000);
	const customer = await store.createCustomer({
		customer_reference: `REF ${name}`,
		name,
		country: "RU",
		...(dob === undefined ? {} : { dob }),
	});
	return customer.customer_id;
}

/** A customer whose last check searched `lists` and found `matches`. */
async function checkedCustomer(
	name: string,
	matches: ReadonlyArray<Match> = [],
	lists: Lists = LISTS,
): Promise<string> {
	const id = await addCustomer(name);
	const screener = screenerFor({ [name]: matches }, lists);
	await new RescanService(store, screener).screenCustomer(id);
	return id;
}

async function customerNow(customerId: string): Promise<CustomerRow> {
	const customer = await store.getCustomer(customerId);
	if (customer === null) throw new Error("customer missing");
	return customer;
}

const stampOf = async (customerId: string): Promise<string | null> =>
	(await customerNow(customerId)).screened_list_version;

/** The listed people on record for a customer. */
async function foundFor(customerId: string): Promise<ReadonlyArray<string>> {
	const rows = await store.listReviewMatches({});
	return rows
		.filter((row) => row.customer_id === customerId)
		.map((row) => row.ofac_entity_id);
}

describe("RescanService.syncWatchlist", () => {
	it("checks nobody when the lists are the ones of the last run and everybody has been checked against them", async () => {
		await checkedCustomer("Ivan Fakovich");
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof(LISTS_STAMP));
		const screener = screenerFor({ "Ivan Fakovich": [makeMatch()] });

		const result = await new RescanService(store, screener).syncWatchlist(
			LISTS_STAMP,
		);

		expect(result).toEqual({
			changed: false,
			newRule: false,
			version: LISTS_STAMP,
			customersScanned: 0,
			newHits: 0,
			clearedHits: 0,
		});
		expect(screener.screen).not.toHaveBeenCalled();
	});

	it("with the same lists still checks everybody who was never checked or was checked against others", async () => {
		const never = await addCustomer("Never Screened");
		await checkedCustomer("Old Lists", [], { DEMO_SDN: "v0" });
		await checkedCustomer("Proven Now");
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof(LISTS_STAMP));
		const screener = screenerFor({});

		const result = await new RescanService(store, screener).syncWatchlist(
			LISTS_STAMP,
		);

		expect(result).toMatchObject({ changed: false, customersScanned: 2 });
		expect([...searchedNames(screener)].sort()).toEqual([
			"Never Screened",
			"Old Lists",
		]);
		expect(await stampOf(never)).toBe(LISTS_STAMP);
	});

	it("checks everybody against new lists and remembers which lists those were", async () => {
		await checkedCustomer("Ivan Fakovich");
		await checkedCustomer("Anna Other");
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof(LISTS_STAMP));
		const screener = screenerFor({}, { DEMO_SDN: "v2" });

		const result = await new RescanService(store, screener).syncWatchlist(
			"DEMO_SDN@v2",
		);

		expect(result).toMatchObject({
			changed: true,
			version: "DEMO_SDN@v2",
			customersScanned: 2,
		});
		expect(screener.screen).toHaveBeenCalledTimes(2);
		expect(await store.getSetting(LAST_SYNCED_VERSION_KEY)).toBe(
			sealProof("DEMO_SDN@v2"),
		);
	});

	it("two calls at once share one run", async () => {
		await addCustomer("Ivan Fakovich");
		await addCustomer("Anna Other");
		const screener = screenerFor({ "Ivan Fakovich": [makeMatch()] });
		const service = new RescanService(store, screener);

		const [first, second] = await Promise.all([
			service.syncWatchlist(LISTS_STAMP),
			service.syncWatchlist(LISTS_STAMP),
		]);

		expect(screener.screen).toHaveBeenCalledTimes(2);
		expect(second).toBe(first);
	});

	it("counts a match that was not there before", async () => {
		await checkedCustomer("Ivan Fakovich");

		const result = await new RescanService(
			store,
			screenerFor({ "Ivan Fakovich": [makeMatch()] }),
		).syncWatchlist("DEMO_SDN@v2");

		expect(result).toMatchObject({ newHits: 1, clearedHits: 0 });
	});

	it("counts a match that is not found any more", async () => {
		const id = await checkedCustomer("Ivan Fakovich", [makeMatch()]);

		const result = await new RescanService(
			store,
			screenerFor({}),
		).syncWatchlist("DEMO_SDN@v2");

		expect(result).toMatchObject({ newHits: 0, clearedHits: 1 });
		expect(await foundFor(id)).toEqual([]);
	});
});

describe("RescanService — positive proof of screening", () => {
	it("records exactly the lists the search went through", async () => {
		const id = await addCustomer("Anna Clean");

		await new RescanService(
			store,
			screenerFor({}, { UN_CONSOLIDATED: "v3", OFAC_SDN: "v9" }),
		).screenCustomer(id);

		expect(await stampOf(id)).toBe("OFAC_SDN@v9|UN_CONSOLIDATED@v3");
	});

	it("a re-check with fewer lists keeps the alert from a list it did not search", async () => {
		const id = await checkedCustomer(
			"Boris Vymyshlyenny",
			[makeMatch({ entity_id: "EU:1", source_list: "EU_CONSOLIDATED" })],
			{ EU_CONSOLIDATED: "v1", OFAC_SDN: "v1" },
		);

		const usOnly = await new RescanService(
			store,
			screenerFor({}, { OFAC_SDN: "v2" }),
		).syncWatchlist("OFAC_SDN@v2");

		expect(usOnly).toMatchObject({ newHits: 0, clearedHits: 0 });
		expect(await foundFor(id)).toEqual(["EU:1"]);
		// And the row says what the last check really covered.
		expect(await stampOf(id)).toBe("OFAC_SDN@v2");
	});

	it("a search that fails leaves the customer unproven", async () => {
		const id = await addCustomer("Anna Clean");
		const service = new RescanService(store, {
			screen: vi.fn().mockRejectedValue(new Error("engine died")),
		});

		await expect(service.rescanAll()).rejects.toThrow("engine died");

		expect(await stampOf(id)).toBeNull();
	});

	it("a check that searched no list proves nothing, so the last real check stays on record", async () => {
		const id = await checkedCustomer("Anna Clean");

		await new RescanService(store, screenerFor({}, {})).screenCustomer(id);

		expect(await stampOf(id)).toBe(LISTS_STAMP);
	});
});

describe("RescanService.syncWatchlist, when a check counts", () => {
	it("goes on where an interrupted check stopped, instead of starting over", async () => {
		await addCustomer("Anna Other");
		await addCustomer("Ivan Fakovich");
		const whole = screenerFor({});
		const interrupted: NameScreener = {
			screen: (query) =>
				query.name === "Anna Other"
					? Promise.reject(new Error("tab closed"))
					: whole.screen(query),
		};
		await expect(
			new RescanService(store, interrupted).syncWatchlist(LISTS_STAMP),
		).rejects.toThrow("tab closed");

		const rest = await new RescanService(store, whole).syncWatchlist(
			LISTS_STAMP,
		);

		expect(rest).toMatchObject({ changed: true, customersScanned: 1 });
	});

	it("checks everybody again after an older rule for names, says so, and does it once", async () => {
		await addCustomer("Anna Clean");
		// An older version of the app wrote down the lists and no rule.
		await store.setSetting(LAST_SYNCED_VERSION_KEY, LISTS_STAMP);
		const service = new RescanService(store, screenerFor({}));

		expect(await service.syncWatchlist(LISTS_STAMP)).toMatchObject({
			changed: true,
			newRule: true,
			customersScanned: 1,
		});
		expect(await service.syncWatchlist(LISTS_STAMP)).toMatchObject({
			changed: false,
			newRule: false,
			customersScanned: 0,
		});
	});

	it("does not speak of a new rule when only the lists changed, or on a first start", async () => {
		const service = new RescanService(store, screenerFor({}));

		const first = await service.syncWatchlist(LISTS_STAMP);
		const newLists = await service.syncWatchlist("DEMO_SDN@v2");

		expect([first, newLists]).toMatchObject([
			{ changed: true, newRule: false },
			{ changed: true, newRule: false },
		]);
	});
});

describe("RescanService, more matches than one check shows", () => {
	/** A customer with one match for each name, decided as it says. */
	async function customerWith(
		statuses: Readonly<Record<string, ReviewRow["resolution_status"]>>,
	): Promise<string> {
		const id = await checkedCustomer(
			"Mohammad Ali",
			Object.keys(statuses).map((entity_id) => makeMatch({ entity_id })),
		);
		const rows = await store.listReviewMatches({ customerId: id });
		for (const { match_id, ofac_entity_id } of rows) {
			const status = statuses[ofac_entity_id];
			if (status === undefined || status === "PENDING") continue;
			await store.resolveMatch(match_id, status);
		}
		return id;
	}

	it("tells the engine what a person already decided, so the next ones move up", async () => {
		const id = await customerWith({
			confirmed: "TRUE_POSITIVE",
			dismissed: "FALSE_POSITIVE",
			closed: "RESOLVED",
			undecided: "PENDING",
		});
		const screener = screenerFor({});

		await new RescanService(store, screener).screenCustomer(id);

		const [query] = vi.mocked(screener.screen).mock.calls[0] ?? [];
		expect([...(query?.decided ?? [])].sort()).toEqual([
			"closed",
			"confirmed",
			"dismissed",
		]);
	});

	it("keeps on record how many matches the check left out", async () => {
		const id = await addCustomer("Mohammad Ali");

		await new RescanService(
			store,
			screenerFor({ "Mohammad Ali": [makeMatch()] }, LISTS, 25),
		).screenCustomer(id);

		expect((await customerNow(id)).matches_left_out).toBe(25);
	});

	it("does not call a match gone that only made room for a closer one", async () => {
		await customerWith({ "made-room": "PENDING", "off-the-list": "PENDING" });

		const summary = await new RescanService(
			store,
			screenerFor(
				{ "Mohammad Ali": [makeMatch({ entity_id: "closer" })] },
				LISTS,
				1,
			),
		).rescanAll();

		expect(summary).toMatchObject({ newHits: 1, clearedHits: 1 });
	});

	it("does not call a decided match gone either: it stays", async () => {
		const id = await customerWith({ confirmed: "TRUE_POSITIVE" });

		const summary = await new RescanService(store, screenerFor({})).rescanAll();

		expect(summary).toMatchObject({ newHits: 0, clearedHits: 0 });
		expect(await foundFor(id)).toEqual(["confirmed"]);
	});
});

describe("RescanService.screenCustomer", () => {
	it("leaves every other customer alone", async () => {
		const ivan = await checkedCustomer("Ivan Fakovich");
		const anna = await checkedCustomer("Anna Other", [
			makeMatch({ entity_id: "other" }),
		]);

		await new RescanService(
			store,
			screenerFor({ "Ivan Fakovich": [makeMatch({ entity_id: "new-one" })] }),
		).screenCustomer(ivan);

		expect(await foundFor(ivan)).toEqual(["new-one"]);
		expect(await foundFor(anna)).toEqual(["other"]);
	});

	it("searches with the customer's country and birth date", async () => {
		const id = await addCustomer("Ivan Fakovich", "1975-03-02");
		const screener = screenerFor({});

		await new RescanService(store, screener).screenCustomer(id);

		expect(screener.screen).toHaveBeenCalledWith(
			expect.objectContaining({
				name: "Ivan Fakovich",
				country: "RU",
				dob: "1975-03-02",
			}),
		);
	});
});

describe("a check speaks only for the customer it checked", () => {
	const ALERT = [makeMatch()];

	it("a customer renamed while others are being checked is checked under the new name", async () => {
		// "Check for updates" over a long list; the person corrects a name meanwhile.
		const renamed = await checkedCustomer("Anna Clean");
		const first = await checkedCustomer("Carla First");
		const service: RescanService = new RescanService(
			store,
			screenerDuring(
				"Carla First",
				async () => {
					await store.updateCustomer(renamed, { name: "Ivan Fakovich" });
					await service.screenCustomer(renamed);
				},
				{ "Ivan Fakovich": ALERT },
			),
		);

		await service.rescanAll();

		expect(await foundFor(renamed)).toEqual(["DEMO_SDN:0001"]);
		expect(await stampOf(first)).toBe(LISTS_STAMP);
	});

	it("a customer renamed during their own check gets the result for the new name", async () => {
		const id = await checkedCustomer("Anna Clean");
		const ownCheck: Promise<unknown>[] = [];
		const service: RescanService = new RescanService(
			store,
			screenerDuring(
				"Anna Clean",
				async () => {
					await store.updateCustomer(id, { name: "Ivan Fakovich" });
					ownCheck.push(service.screenCustomer(id));
				},
				{ "Ivan Fakovich": ALERT },
			),
		);

		await service.rescanAll();
		await Promise.all(ownCheck);

		expect(await foundFor(id)).toEqual(["DEMO_SDN:0001"]);
		expect(await stampOf(id)).toBe(LISTS_STAMP);
	});

	it("a customer changed during their check, and not checked since, stays due", async () => {
		const id = await checkedCustomer("Anna Clean");
		const service = new RescanService(
			store,
			screenerDuring("Anna Clean", () =>
				store.updateCustomer(id, { country: "BY" }),
			),
		);

		await service.rescanAll();

		expect(await stampOf(id)).toBeNull();
	});

	it("an older check that ends late does not replace a newer one", async () => {
		const id = await checkedCustomer("Ivan Fakovich");
		const newer = new RescanService(
			store,
			screenerFor({ "Ivan Fakovich": ALERT }, { DEMO_SDN: "v2" }),
		);
		const older = new RescanService(
			store,
			screenerDuring("Ivan Fakovich", () => newer.screenCustomer(id)),
		);

		await older.rescanAll();

		expect(await foundFor(id)).toEqual(["DEMO_SDN:0001"]);
		expect(await stampOf(id)).toBe("DEMO_SDN@v2");
	});

	it("a customer deleted meanwhile does not stop the check of the others", async () => {
		const left = await addCustomer("Anna Clean");
		const deleted = await addCustomer("Bea Gone");
		await addCustomer("Carla First");
		const service = new RescanService(
			store,
			screenerDuring("Carla First", () => store.deleteCustomer(deleted)),
		);

		await expect(service.rescanAll()).resolves.toMatchObject({
			customersScanned: 2,
		});

		expect(await stampOf(left)).toBe(LISTS_STAMP);
	});
});

describe("a change of strictness", () => {
	const STRICT = { sensitivity: "strict", overrides: {} } as const;

	it("makes every customer due at once, even if the page is closed before the new check ends", async () => {
		const ids = [
			await checkedCustomer("Anna Clean"),
			await checkedCustomer("Ivan Fakovich", [makeMatch()]),
		];

		await saveScreeningConfig(store, STRICT);

		expect(await Promise.all(ids.map(stampOf))).toEqual([null, null]);
	});

	it("so the next start checks them again, although the lists are the same", async () => {
		await checkedCustomer("Anna Clean");
		await store.setSetting(LAST_SYNCED_VERSION_KEY, sealProof(LISTS_STAMP));
		await saveScreeningConfig(store, STRICT);
		const screener = screenerFor({});

		await new RescanService(store, screener).syncWatchlist(LISTS_STAMP);

		expect(screener.screen).toHaveBeenCalledWith(
			expect.objectContaining({ name: "Anna Clean", threshold: 0.75 }),
		);
	});

	it("during a first check throws that result away, because it was the old strictness", async () => {
		const id = await addCustomer("Anna Clean");
		const service = new RescanService(
			store,
			screenerDuring("Anna Clean", () => saveScreeningConfig(store, STRICT)),
		);

		await service.rescanAll();

		expect(await stampOf(id)).toBeNull();
	});
});

import type { Match, ScreenQuery, ScreenResponse } from "@amlfilter/browser";
import { EMPTY_IDENTIFIERS } from "@amlfilter/browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NameScreener } from "./check";
import { DuplicateReferenceError, NotFoundError } from "./errors";
import { LocalOnboardingService, ONBOARDING_THRESHOLD } from "./onboarding";
import { RescanService } from "./rescan";
import { saveScreeningConfig } from "./screening_config";
import { memoryStore } from "./test/memoryStore";
import type { CustomerRow, WorkstationStore } from "./types";

let store: WorkstationStore;

beforeEach(async () => {
	store = await memoryStore();
});

const IVAN = { customer_reference: "R-1", name: "Ivan Fakovich" } as const;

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
		reasons: [
			{
				signal: "name_vector",
				value: 0.95,
				weight: 0.55,
				contribution: 0.52,
				description: "Vector similarity",
			},
		],
		explanation: "Match due to: strong vector similarity",
		...overrides,
	};
}

interface Search {
	readonly lists?: ScreenResponse["lists_searched"];
	readonly leftOut?: number;
	/** What happens on the page while the first search runs. */
	readonly meanwhile?: () => Promise<unknown>;
}

/** A search that finds `matches`, whoever is asked about. */
function makeScreener(
	matches: ReadonlyArray<Match>,
	{ lists = { DEMO_SDN: "v1" }, leftOut = 0, meanwhile }: Search = {},
): NameScreener {
	let pending = meanwhile;
	return {
		screen: vi.fn(async (_query: ScreenQuery): Promise<ScreenResponse> => {
			const happen = pending;
			pending = undefined;
			await happen?.();
			return {
				request_id: "req-1",
				matches,
				left_out: leftOut,
				list_versions_used: {},
				lists_searched: lists,
				execution_time_ms: 1,
			};
		}),
	};
}

async function onlyCustomer(): Promise<CustomerRow> {
	const [customer] = await store.listCustomers();
	if (customer === undefined) throw new Error("customer missing");
	return customer;
}

describe("LocalOnboardingService", () => {
	it("stores the customer and the matches the search found, sorted into tiers", async () => {
		const screener = makeScreener([
			makeMatch({ entity_id: "e-strong", score: 0.95 }),
			makeMatch({ entity_id: "e-possible", score: 0.72 }),
		]);

		const { customer, matches } = await new LocalOnboardingService(
			store,
			screener,
		).onboard({ ...IVAN, country: "RU" });

		// Nothing set up yet, so the search runs at the balanced floor.
		expect(screener.screen).toHaveBeenCalledWith({
			name: "Ivan Fakovich",
			country: "RU",
			dob: null,
			decided: [],
			threshold: ONBOARDING_THRESHOLD,
		});
		expect(matches).toMatchObject([
			{
				ofac_entity_id: "e-strong",
				tier: "STRONG",
				resolution_status: "PENDING",
				sanctioned_name: "Ivan Fakovich",
				reasons: [{ signal: "name_vector" }],
			},
			{ ofac_entity_id: "e-possible", tier: "POSSIBLE" },
		]);
		expect(await store.listReviewMatches({})).toEqual(matches);
		expect(await onlyCustomer()).toEqual(customer);
	});

	it("keeps the birth date and searches with it", async () => {
		const screener = makeScreener([]);

		const { customer } = await new LocalOnboardingService(
			store,
			screener,
		).onboard({ ...IVAN, country: "RU", dob: "1975-03-02" });

		expect(customer.dob).toBe("1975-03-02");
		expect(screener.screen).toHaveBeenCalledWith({
			name: "Ivan Fakovich",
			country: "RU",
			dob: "1975-03-02",
			decided: [],
			threshold: ONBOARDING_THRESHOLD,
		});
	});

	it("searches as strictly as the settings say", async () => {
		await saveScreeningConfig(store, { sensitivity: "strict", overrides: {} });
		const screener = makeScreener([]);

		await new LocalOnboardingService(store, screener).onboard(IVAN);

		expect(screener.screen).toHaveBeenCalledWith(
			expect.objectContaining({ threshold: 0.75 }),
		);
	});

	it("fills in what was not given", async () => {
		const { customer } = await new LocalOnboardingService(
			store,
			makeScreener([]),
		).onboard(IVAN);

		expect(customer).toMatchObject({
			country: null,
			dob: null,
			onboarded_by: "local",
			id_documents: [],
		});
	});

	it("a clean customer names the lists that were searched", async () => {
		// The page words its "no match" from this row.
		const { customer, matches } = await new LocalOnboardingService(
			store,
			makeScreener([], { lists: { OFAC_SDN: "v9" } }),
		).onboard(IVAN);

		expect(matches).toEqual([]);
		expect(customer.screened_list_version).toBe("OFAC_SDN@v9");
	});

	it("says how many matches there was no room for", async () => {
		const { customer } = await new LocalOnboardingService(
			store,
			makeScreener([makeMatch()], { leftOut: 3 }),
		).onboard(IVAN);

		expect(customer.matches_left_out).toBe(3);
	});

	it("with every list switched off, records that no list was searched", async () => {
		const { customer } = await new LocalOnboardingService(
			store,
			makeScreener([], { lists: {} }),
		).onboard(IVAN);

		expect(customer.screened_list_version).toBe("");
	});

	it("a search that fails leaves the new customer unproven", async () => {
		const screener = {
			screen: vi.fn().mockRejectedValue(new Error("engine died")),
		};

		await expect(
			new LocalOnboardingService(store, screener).onboard(IVAN),
		).rejects.toThrow("engine died");

		expect((await onlyCustomer()).screened_list_version).toBeNull();
	});

	it("a reference that is taken is refused before anything is searched (service.py:59)", async () => {
		const screener = makeScreener([makeMatch()]);
		const service = new LocalOnboardingService(store, screener);
		await service.onboard(IVAN);

		await expect(
			service.onboard({ ...IVAN, name: "Ann" }),
		).rejects.toBeInstanceOf(DuplicateReferenceError);

		expect(screener.screen).toHaveBeenCalledTimes(1);
	});
});

describe("LocalOnboardingService — while the first check runs", () => {
	it("another check may finish first: the answer is what is on record", async () => {
		// On a device's first visit the check of all customers starts at the same time.
		const everybody = new RescanService(store, makeScreener([makeMatch()]));
		const screener = makeScreener([makeMatch()], {
			meanwhile: () => everybody.rescanAll(),
		});

		const { customer, matches } = await new LocalOnboardingService(
			store,
			screener,
		).onboard(IVAN);

		expect(matches.map((match) => match.ofac_entity_id)).toEqual([
			"DEMO_SDN:0001",
		]);
		expect(customer.screened_list_version).toBe("DEMO_SDN@v1");
		const [match] = matches;
		const events = await store.getMatchEvents(match?.match_id ?? "");
		expect(events.map((event) => event.event_type)).toEqual(["DETECTED"]);
	});

	it("a corrected name is not answered with the result for the old one", async () => {
		const screener = makeScreener([], {
			meanwhile: async () => {
				const { customer_id } = await onlyCustomer();
				await store.updateCustomer(customer_id, { name: "Ivan Fakovitch" });
			},
		});

		const { customer } = await new LocalOnboardingService(
			store,
			screener,
		).onboard(IVAN);

		expect(customer).toMatchObject({
			name: "Ivan Fakovitch",
			screened_list_version: null,
		});
	});

	it("a customer deleted meanwhile is reported as gone", async () => {
		const screener = makeScreener([], {
			meanwhile: async () => {
				await store.deleteCustomer((await onlyCustomer()).customer_id);
			},
		});

		await expect(
			new LocalOnboardingService(store, screener).onboard(IVAN),
		).rejects.toBeInstanceOf(NotFoundError);
	});
});

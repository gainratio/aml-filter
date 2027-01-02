// What an update must not do to a customer somebody already worked on.
//
// The rows are the ones the app itself stored as it was live on 2027-01-01 (commit
// 641c068), read out of the browser's database: a check of "Mohammad Ali" kept the
// 20 matches with the highest score, and a person confirmed one of them, Al-houthi,
// with a note. `listed` is what the four lists published that day under that name:
// 45 entries hold both words, more than one check hands over, and the other nine
// are lookalikes the old rule had let in.

import {
	type AmlVectorIndexFactory,
	buildLoadedFromBundleFiles,
	createMultiListScreeningEngine,
	EMBEDDING_DIM,
	type LoadedWatchlist,
} from "@amlfilter/browser";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import live from "./__fixtures__/live-version/mohammad-ali.json";
import * as operations from "./db/operations";
import { migrate } from "./db/schema";
import {
	openMemoryDatabase,
	type SqlDatabase,
	type SqlValue,
} from "./db/sqlite";
import { RescanService } from "./rescan";
import type { ReviewRow, WorkstationStore } from "./types";

const VERSION = "2027-01-01";
const LISTS = ["EU_CONSOLIDATED", "OFAC_SDN", "UK_OFSI", "UN_CONSOLIDATED"];
const LISTS_NOW = LISTS.map((list) => `${list}@${VERSION}`).join("|");
const CUSTOMER = live.customers[0]?.customer_id ?? "";
const AL_HOUTHI = "OFAC_SDN:52914";

/** No language model in a unit test: by meaning nobody is alike, so only the words
 * of the names count. */
const nobodyAlike: AmlVectorIndexFactory = () =>
	Promise.resolve({
		clear: async () => undefined,
		insertKeyed: async () => undefined,
		stats: async () => ({ vectorCount: 0 }),
		search: async () => [],
		lookupIds: async () => [],
		searchByIds: async (_: unknown, ids: ReadonlyArray<string>) =>
			ids.map((id) => ({ id, distance: 1 })),
	} as unknown as Awaited<ReturnType<AmlVectorIndexFactory>>);

/** One of the four lists, as its signed files would load. */
function loadedList(listId: string): LoadedWatchlist {
	const lines = live.listed
		.filter((entity) => entity.source_list === listId)
		.map((entity) => JSON.stringify(entity));
	const meta = {
		listId,
		version: VERSION,
		generatedAt: `${VERSION}T00:00:00Z`,
		model: "none",
		dim: EMBEDDING_DIM,
		entitiesCount: lines.length,
	};
	const encode = (text: string) => new TextEncoder().encode(text);
	return buildLoadedFromBundleFiles(
		{
			entitiesJsonl: encode(lines.join("\n")),
			vectorsF32: new Uint8Array(
				new Float32Array(lines.length * EMBEDDING_DIM).buffer,
			),
			meta: encode(JSON.stringify(meta)),
			manifestHash: "",
		},
		nobodyAlike,
	);
}

/** The store as the DB worker offers it, without the worker in between. */
function storeOver(db: SqlDatabase): WorkstationStore {
	return {
		listCustomers: async () => operations.listCustomers(db),
		getCustomer: async (id) => operations.getCustomer(db, id),
		listReviewMatches: async (filters) =>
			operations.listReviewMatches(db, filters),
		replaceMatches: async (...args) => operations.replaceMatches(db, ...args),
		markScreened: async (...args) => operations.markScreened(db, ...args),
		getSetting: async (key) => operations.getSetting(db, key),
		setSetting: async (...args) => operations.setSetting(db, ...args),
	} satisfies Partial<WorkstationStore> as unknown as WorkstationStore;
}

function insert(
	db: SqlDatabase,
	table: string,
	row: Readonly<Record<string, SqlValue>>,
): void {
	const columns = Object.keys(row);
	db.exec(
		`INSERT INTO ${table} (${columns.join(", ")})
		 VALUES (${columns.map(() => "?").join(", ")})`,
		Object.values(row),
	);
}

describe("a customer an earlier version of the app checked", () => {
	let db: SqlDatabase;
	let service: RescanService;

	beforeEach(async () => {
		db = await openMemoryDatabase();
		migrate(db);
		for (const row of live.customers) insert(db, "customers", row);
		for (const row of live.kyc_matches) insert(db, "kyc_matches", row);
		for (const row of live.settings) insert(db, "settings", row);
		service = new RescanService(
			storeOver(db),
			createMultiListScreeningEngine(
				LISTS.map(loadedList),
				{ embed: async () => new Float32Array(EMBEDDING_DIM) },
				{ default: 0.65 },
			),
		);
	});

	afterEach(() => {
		db.close();
	});

	function matches(): ReadonlyArray<ReviewRow> {
		return operations.listReviewMatches(db, { customerId: CUSTOMER });
	}

	function open(): ReadonlyArray<ReviewRow> {
		return matches().filter((row) => row.resolution_status === "PENDING");
	}

	function leftOut(): number | undefined {
		return operations.getCustomer(db, CUSTOMER)?.matches_left_out;
	}

	it("is checked again although the lists are the same, and keeps the confirmed match as it was", async () => {
		const before = live.kyc_matches.find(
			(row) => row.ofac_entity_id === AL_HOUTHI,
		);

		const result = await service.syncWatchlist(LISTS_NOW);

		expect(result).toMatchObject({
			changed: true,
			newRule: true,
			customersScanned: 1,
		});
		expect(
			matches().find((row) => row.ofac_entity_id === AL_HOUTHI),
		).toMatchObject({
			match_id: before?.match_id,
			resolution_status: "TRUE_POSITIVE",
			reviewer_id: "Test Analyst",
			review_notes: "Same birth date as on the passport.",
		});
		expect(open()).toHaveLength(20);
		expect(leftOut()).toBe(25);
	});

	it("brings the next ones when those on record are decided, until nobody is left", async () => {
		await service.syncWatchlist(LISTS_NOW);
		const decided = new Set<string>();
		const rounds: Array<readonly [open: number, leftOut: number | undefined]> =
			[];
		while (open().length > 0) {
			rounds.push([open().length, leftOut()]);
			for (const row of open()) {
				decided.add(row.ofac_entity_id);
				operations.resolveMatch(db, row.match_id, "FALSE_POSITIVE");
			}
			await service.screenCustomer(CUSTOMER);
		}

		expect(rounds).toEqual([
			[20, 25],
			[20, 5],
			[5, 0],
		]);
		expect(decided.size).toBe(45);
		expect(leftOut()).toBe(0);
	});
});

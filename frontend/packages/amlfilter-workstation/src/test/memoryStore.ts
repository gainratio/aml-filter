// The real store operations over an in-memory SQLite database, behind the same
// asynchronous surface as the DB Worker. Test code only: a hand-written fake
// would repeat the rules it is there to test.

import {
	createCustomer,
	createCustomers,
	deleteCustomer,
	deleteUntouched,
	getCustomer,
	getMatchEvents,
	getSetting,
	listCustomers,
	listReviewMatches,
	resolveMatch,
	saveScreeningSettings,
	setSetting,
	storeCheck,
	updateCustomer,
} from "../db/operations";
import { migrate } from "../db/schema";
import { openMemoryDatabase, type SqlDatabase } from "../db/sqlite";
import type { WorkstationStore } from "../types";

/** A store over a new, empty database. */
export async function memoryStore(): Promise<WorkstationStore> {
	const db = await openMemoryDatabase();
	migrate(db);
	return storeOver(db);
}

/** A store over a database a test has filled itself. */
export function storeOver(db: SqlDatabase): WorkstationStore {
	return {
		open: async () => migrate(db),
		createCustomer: async (payload) => createCustomer(db, payload),
		createCustomers: async (payloads) => createCustomers(db, payloads),
		listCustomers: async () => listCustomers(db),
		getCustomer: async (customerId) => getCustomer(db, customerId),
		updateCustomer: async (customerId, patch) =>
			updateCustomer(db, customerId, patch),
		deleteCustomer: async (customerId) => deleteCustomer(db, customerId),
		deleteUntouched: async (customerIds) => deleteUntouched(db, customerIds),
		storeCheck: async (check) => storeCheck(db, check),
		listReviewMatches: async (customerId) => listReviewMatches(db, customerId),
		resolveMatch: async (...decision) => resolveMatch(db, ...decision),
		getMatchEvents: async (matchId) => getMatchEvents(db, matchId),
		getSetting: async (key) => getSetting(db, key),
		setSetting: async (key, value) => setSetting(db, key, value),
		saveScreeningSettings: async (settings) =>
			saveScreeningSettings(db, settings),
	};
}

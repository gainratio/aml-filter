/**
 * The customers, and the lists a check made now would go through: what the pages
 * that never need the engine themselves have to know. Reading it starts no
 * engine and downloads no list.
 */
import type { CatalogListInfo } from "@amlfilter/browser";
import { apiClient, type CustomerResponse } from "./api";
import { isDue } from "./customerScreening";
import { workstation } from "./workstation";

export interface CustomerBook {
	readonly customers: ReadonlyArray<CustomerResponse>;
	/** Every list the website offers; null when that could not be read. */
	readonly catalog: ReadonlyArray<CatalogListInfo> | null;
	/** The stamp a check made now would leave; null when nobody can say. */
	readonly version: string | null;
}

export const EMPTY_BOOK: CustomerBook = {
	customers: [],
	catalog: null,
	version: null,
};

export async function readCustomerBook(): Promise<CustomerBook> {
	const handle = await workstation();
	const [customers, catalog] = await Promise.all([
		apiClient.listCustomers(),
		handle.publishedLists().catch(() => null),
	]);
	return { customers, catalog, version: await handle.versionInUse(catalog) };
}

/** How many customers nobody checked against the lists in use now, the way names
 * are compared now. */
export function dueCustomers({ customers, version }: CustomerBook): number {
	return customers.filter(({ screened_list_version }) =>
		isDue(screened_list_version, version),
	).length;
}

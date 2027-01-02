/**
 * Which lists the public /screen search covers, per device.
 *
 * The home page promises four lists (US OFAC, EU, UN, UK), so a desktop searches
 * all of them. Measured against the live bundle (2026-09-26, 32,325 entries):
 * all four eager cost +161 MB RSS and +1.2 s cold boot over OFAC-only, with
 * 0.3–0.8 s searches. Phones start on US OFAC only: loading all four eagerly is
 * what ran iOS Safari out of memory before (PR #71), and the bounded streaming
 * mode takes ~8 s per search (each list is re-read and re-verified one at a
 * time), too slow for search-as-you-type. A phone can still opt in to all four
 * with one tap, which uses that bounded streaming mode. The choice is saved with
 * the settings of the whole app, so Customers uses it too, and a phone that was
 * asked once starts with it.
 */
import type { CatalogListInfo, RuntimeSelection } from "@amlfilter/browser";
import {
	type BrowserMemorySignals,
	isMobileBrowser,
	US_LIST_ID,
} from "../lib/memoryPolicy";

/** Every list in the catalog, all in memory. */
export const EVERY_LIST: RuntimeSelection = { residency: "eager" };

/** Every list in the catalog, one in memory at a time. */
export const EVERY_LIST_BY_TURNS: RuntimeSelection = { residency: "streaming" };

export const US_LIST_ONLY: RuntimeSelection = {
	enabledLists: [US_LIST_ID],
	residency: "eager",
};

/** True when only the list that a phone starts with is searched. */
export function isUsListOnly({ enabledLists }: RuntimeSelection): boolean {
	return enabledLists?.join() === US_LIST_ID;
}

/** What a phone searches once somebody has chosen lists on it. */
function phoneSelection(
	chosen: ReadonlyArray<string> | null,
): RuntimeSelection {
	if (chosen === null || chosen.length === 0) return US_LIST_ONLY;
	return {
		enabledLists: chosen,
		residency: chosen.length === 1 ? "eager" : "streaming",
	};
}

/** What the search starts with: every list on a computer, whatever is chosen for
 * the customers; the chosen lists on a phone or tablet, or else the US list. */
export async function openingSelection(
	readChosen: () => Promise<ReadonlyArray<string> | null>,
	signals?: BrowserMemorySignals,
): Promise<RuntimeSelection> {
	return isMobileBrowser(signals)
		? phoneSelection(await readChosen())
		: EVERY_LIST;
}

/** The lists of the catalog that a selection covers, and those it leaves out. */
export function splitCatalog(
	catalog: ReadonlyArray<CatalogListInfo>,
	{ enabledLists }: RuntimeSelection,
) {
	const covers = ({ id }: CatalogListInfo) =>
		enabledLists?.includes(id) ?? true;
	return {
		selected: catalog.filter(covers),
		leftOut: catalog.filter((list) => !covers(list)),
	};
}

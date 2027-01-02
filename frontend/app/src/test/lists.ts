// The four lists the website offers, for tests: their real ids, order and sizes
// on 1 January 2027, as copies fetched on a day the test picks.
import { type CatalogListInfo, compositeVersion } from "@amlfilter/browser";

const ENTRIES = {
	OFAC_SDN: 19_635,
	UN_CONSOLIDATED: 1_008,
	EU_CONSOLIDATED: 8_009,
	UK_OFSI: 5_791,
} as const;

/** One list, as the copy the website fetched on `day` ("2027-01-01"). */
export function publishedList(
	id: keyof typeof ENTRIES,
	day: string,
): CatalogListInfo {
	return {
		id,
		title: id,
		version: day,
		entitiesCount: ENTRIES[id],
		fetchedAt: `${day}T06:10:00Z`,
		agedFrom: "fetchedAt",
		sourceUpdatedAt: null,
		stale: false,
		staleReason: null,
	};
}

/** All four lists, as the copies the website fetched on `day`. */
export function publishedLists(day: string): CatalogListInfo[] {
	return [
		publishedList("OFAC_SDN", day),
		publishedList("UN_CONSOLIDATED", day),
		publishedList("EU_CONSOLIDATED", day),
		publishedList("UK_OFSI", day),
	];
}

/** The stamp a check against `lists` leaves on a customer. */
export function stampOf(lists: ReadonlyArray<CatalogListInfo>): string {
	return compositeVersion(
		Object.fromEntries(lists.map(({ id, version }) => [id, version])),
	);
}

/**
 * What a search, or the last check of a customer, covered and what it did not.
 *
 * This is the one place that decides whether "no match" may look like an
 * all-clear. It may only when every list was searched and no copy is out of date
 * (`kind: "full"`). A wrong all-clear is the worst thing this app can show.
 */
import {
	type CatalogListInfo,
	parseCompositeVersion,
} from "@amlfilter/browser";
import type { ReviewMatch } from "./api";
import { listAge } from "./listAge";

/**
 * From this age a list counts as out of date. Our website fetches every list
 * once a day, weekends and holidays included. One missed run stays under this
 * limit; a copy this old lacks the people added since then.
 */
export const OLD_LIST_AFTER_DAYS = 2;

/**
 * Download size per entry, to say how big "search all lists" is before the tap.
 * Measured on aml-filter.com with a phone profile on 1 January 2027: 22.4 MB for
 * the 14,808 entries of the EU, UN and UK lists. Nearly all of it is the numbers
 * each name is compared with, which hardly compress.
 */
const BYTES_PER_ENTRY = 1_515;

export type CoverageKind =
	| "full"
	| "outOfDate"
	| "partial"
	| "none"
	| "unknown";

/** One searched list, as the copy that was searched. */
export interface CoveredList {
	readonly id: string;
	readonly title: string | undefined;
	readonly version: string;
	/** When that copy was fetched; null when nothing on record says. */
	readonly fetchedAt: string | null;
	readonly outOfDate: boolean;
}

export interface ListCoverage {
	readonly kind: CoverageKind;
	readonly searched: ReadonlyArray<CoveredList>;
	readonly notSearched: ReadonlyArray<CatalogListInfo>;
}

/**
 * True when a copy of a list is too old to clear anyone: past the limit, or of
 * an age nobody can read.
 */
export function isOutOfDate(
	fetchedAt: string | null,
	now: Date = new Date(),
): boolean {
	const age = listAge(fetchedAt, now);
	return (
		age === null || (age.unit === "day" && age.value >= OLD_LIST_AFTER_DAYS)
	);
}

/** A published list's version is the day it was fetched. */
const DAY_VERSION = /^\d{4}-\d{2}-\d{2}$/;

function coveredList(
	id: string,
	version: string,
	entry: CatalogListInfo | undefined,
	now: Date,
): CoveredList {
	const fetchedAt =
		entry?.version === version
			? entry.fetchedAt
			: DAY_VERSION.test(version)
				? version
				: null;
	return {
		id,
		title: entry?.title,
		version,
		fetchedAt,
		outOfDate: isOutOfDate(fetchedAt, now),
	};
}

function coverageKind(
	searched: ReadonlyArray<CoveredList>,
	notSearched: ReadonlyArray<CatalogListInfo>,
): CoverageKind {
	if (searched.length === 0) return "none";
	if (notSearched.length > 0) return "partial";
	return searched.some((list) => list.outOfDate) ? "outOfDate" : "full";
}

/**
 * Compare the lists a check went through (id to version, or null when that was
 * not recorded) with every list the website offers (null when unreadable).
 */
export function listCoverage(
	searched: Readonly<Record<string, string>> | null,
	catalog: ReadonlyArray<CatalogListInfo> | null,
	now: Date = new Date(),
): ListCoverage {
	const known = catalog ?? [];
	const versions = new Map(Object.entries(searched ?? {}));
	const ids = new Set([...known.map(({ id }) => id), ...versions.keys()]);
	const covered: CoveredList[] = [];
	for (const id of ids) {
		const version = versions.get(id);
		if (version !== undefined) {
			const entry = known.find((list) => list.id === id);
			covered.push(coveredList(id, version, entry, now));
		}
	}
	const notSearched = known.filter(({ id }) => !versions.has(id));
	return {
		kind:
			searched === null || known.length === 0
				? "unknown"
				: coverageKind(covered, notSearched),
		searched: covered,
		notSearched,
	};
}

/** {@link listCoverage} for a stored check, from the stamp it left behind. */
export function checkCoverage(
	stamp: string | null,
	catalog: ReadonlyArray<CatalogListInfo> | null,
	now?: Date,
): ListCoverage {
	return listCoverage(
		stamp === null ? null : parseCompositeVersion(stamp),
		catalog,
		now,
	);
}

/** The lists the check that left `stamp` went through; null when nobody knows. */
export function searchedIds(
	stamp: string | null,
): ReadonlyArray<string> | null {
	const versions = stamp === null ? null : parseCompositeVersion(stamp);
	return versions === null ? null : Object.keys(versions);
}

/** Why a check found none of some matches itself. */
export interface OlderMatches {
	/** The lists they are on, when it left out all of those. */
	readonly leftOut: ReadonlyArray<string>;
	/** It looked, and did not find them again. */
	readonly gone: boolean;
}

/** Compare `matches` with a check that went through the lists `searched`. */
export function olderMatches(
	matches: ReadonlyArray<ReviewMatch>,
	searched: ReadonlyArray<string> | null,
): OlderMatches {
	const wasSearched = (id: string) =>
		searched === null || searched.includes(id);
	const lists = [...new Set(matches.map(({ source_list }) => source_list))];
	if (!lists.some(wasSearched)) return { leftOut: lists, gone: false };
	const foundAgain = matches.some(
		({ source_list, review_state }) =>
			wasSearched(source_list) && review_state !== "NOT_FOUND",
	);
	return { leftOut: [], gone: !foundAgain };
}

/** About how much searching `lists` as well downloads. */
export function downloadBytes(lists: ReadonlyArray<CatalogListInfo>): number {
	return lists.reduce(
		(total, list) => total + list.entitiesCount * BYTES_PER_ENTRY,
		0,
	);
}

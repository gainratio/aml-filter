/**
 * The words for what a check covered: the same on every screen and in every
 * file that leaves the app, so a partial check reads the same everywhere.
 */
import type { CatalogListInfo } from "@amlfilter/browser";
import type { TFunction } from "i18next";
import { listAge } from "./listAge";
import {
	type CoveredList,
	isOutOfDate,
	type ListCoverage,
	type OlderMatches,
} from "./listCoverage";
import { listShortName } from "./plainLabels";

type Translate = TFunction<"common"> | TFunction;

/** The app ships in English only; this fixes "1 January 2027", "US, UN and EU". */
const LOCALE = "en-GB";
const AND = new Intl.ListFormat(LOCALE, { type: "conjunction" });
const DAY = new Intl.DateTimeFormat(LOCALE, {
	dateStyle: "long",
	timeZone: "UTC",
});

interface NamedList {
	readonly id: string;
	readonly title?: string | undefined;
}

/** "US, UN and EU". */
export function listNames(
	lists: ReadonlyArray<NamedList>,
	t: Translate,
): string {
	return AND.format(lists.map(({ id, title }) => listShortName(id, t, title)));
}

/** "1 January 2027", or null when the instant cannot be read. */
export function dayText(instant: string | null): string | null {
	const ms = Date.parse(instant ?? "");
	return Number.isNaN(ms) ? null : DAY.format(ms);
}

/** Each list with the date of the copy that was searched: "US (1 January 2027)". */
export function datedNames(
	lists: ReadonlyArray<CoveredList>,
	t: Translate,
): string {
	return lists
		.map((list) =>
			(t as TFunction)("common:coverage.datedList", {
				list: listShortName(list.id, t, list.title),
				date: dayText(list.fetchedAt) ?? t("common:coverage.dateUnknown"),
			}),
		)
		.join(", ");
}

/** The day that all the copies are from; null when they differ or none is known. */
export function sharedDay(lists: ReadonlyArray<CoveredList>): string | null {
	const [first, ...others] = new Set(lists.map((l) => dayText(l.fetchedAt)));
	return others.length === 0 ? (first ?? null) : null;
}

/** The one date the lists share, or each list with its own. */
export function listDates(
	lists: ReadonlyArray<CoveredList>,
	t: Translate,
): string {
	return sharedDay(lists) ?? datedNames(lists, t);
}

function oldListSentences(
	lists: ReadonlyArray<CoveredList>,
	t: TFunction,
	now: Date,
): string[] {
	const byDay = new Map<string | null, CoveredList[]>();
	for (const list of lists) {
		const day = dayText(list.fetchedAt);
		byDay.set(day, [...(byDay.get(day) ?? []), list]);
	}
	return [...byDay].map(([date, group]) => {
		const names = { count: group.length, lists: listNames(group, t) };
		const age = listAge(group[0]?.fetchedAt, now)?.duration;
		if (age !== undefined) {
			return t("common:coverage.old", { ...names, date, age });
		}
		const unknown = t("common:coverage.ageUnknown", names);
		// A date, and still no age: it lies ahead of this device's clock.
		return date === null
			? unknown
			: `${unknown} ${t("common:coverage.clockBehind")}`;
	});
}

/** One sentence for each thing a check did not cover; none for a full check. */
export function coverageSentences(
	{ kind, searched, notSearched }: ListCoverage,
	t: Translate,
	now: Date = new Date(),
): string[] {
	const say = t as TFunction;
	if (kind === "none") return [say("common:coverage.none")];
	if (kind === "unknown") {
		const missing = searched.length === 0 ? "unknown" : "catalogUnknown";
		return [say(`common:coverage.${missing}`)];
	}
	const leftOut =
		notSearched.length === 0
			? []
			: [
					say("common:coverage.notSearched", {
						count: notSearched.length,
						lists: listNames(notSearched, t),
					}),
				];
	const old = searched.filter((list) => list.outOfDate);
	return [...leftOut, ...oldListSentences(old, say, now)];
}

/** Why the last check found none of some matches itself; nothing when it did. */
export function olderMatchSentences(
	{ leftOut, gone }: OlderMatches,
	t: Translate,
): string[] {
	const say = t as TFunction;
	if (leftOut.length > 0) {
		const lists = leftOut.map((id) => ({ id }));
		return [
			say("common:coverage.foundOnLeftOut", {
				count: lists.length,
				lists: listNames(lists, t),
			}),
		];
	}
	return gone ? [say("common:coverage.notFoundAgain")] : [];
}

/**
 * How old a list on offer is, in words, and whether that is a warning.
 *
 * "List verified." says only that the signature is right. A perfectly signed
 * list can still be months old, so its age is always stated, and an age that
 * cannot be read says so instead of passing for fresh. A list that carries only
 * the bundle's build time (`agedFrom: "generatedAt"`) is worded as exactly that.
 */
export function listAgeText(
	list: CatalogListInfo | null,
	t: Translate,
	now: Date = new Date(),
): { readonly text: string; readonly outOfDate: boolean } {
	const say = t as TFunction;
	const age = listAge(list?.fetchedAt, now);
	if (list === null || age === null) {
		return { text: say("common:listAge.unknown"), outOfDate: true };
	}
	const date = dayText(list.fetchedAt);
	const outOfDate = isOutOfDate(list.fetchedAt, now);
	if (!outOfDate && !list.stale) {
		const key = list.agedFrom === "generatedAt" ? "freshFromBundle" : "fresh";
		const text = say(`common:listAge.${key}`, { age: age.phrase, date });
		return { text, outOfDate };
	}
	const key = list.staleReason === null ? "old" : "oldWithReason";
	return {
		text: say(`common:listAge.${key}`, {
			age: age.duration,
			date,
			reason: list.staleReason,
		}),
		outOfDate,
	};
}

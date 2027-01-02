/**
 * The words for a customer's last check: a short badge, and what the badge
 * leaves out. The customers table and every file made from it use these, so a
 * file can never claim more than the screen does.
 */
import type { CatalogListInfo } from "@amlfilter/browser";
import type { TFunction } from "i18next";
import type { CheckedLists, CustomerResponse } from "./api";
import { coverageSentences, datedNames, listNames } from "./coverageText";
import { hasNextMatches, type ScreeningView } from "./customerScreening";
import { checkCoverage, type ListCoverage } from "./listCoverage";

export interface ScreeningWords {
	readonly badge: string;
	/** Which lists the check went through and which it left out. */
	readonly details: ReadonlyArray<string>;
}

const KEY = "customers:list.screening";

function searchedLists({ searched }: ListCoverage, t: TFunction) {
	return { count: searched.length, lists: listNames(searched, t) };
}

function badgeText(
	{ state, open, more, coverage }: ScreeningView,
	t: TFunction,
) {
	const shortOfClear = state === "partial" || state === "partialCleared";
	if (shortOfClear && coverage !== null) {
		const text = `${KEY}.shortOfClear.${coverage.kind}`;
		return t(text, searchedLists(coverage, t));
	}
	return more > 0 && (state === "toReview" || state === "confirmed")
		? t(`${KEY}.thenMore.${state}`, { open, more })
		: t(`${KEY}.${state}`, { count: open, more });
}

/** What the check found out about this one customer. */
function ownSentences(view: ScreeningView, t: TFunction): string[] {
	if (hasNextMatches(view)) return [t(`${KEY}.nextOnes`)];
	return view.state === "partialCleared" ? [t(`${KEY}.allDismissed`)] : [];
}

/** "No match on the US list.", before the sentences on what was left out. */
function noMatchSentences(
	{ state }: ScreeningView,
	coverage: ListCoverage,
	t: TFunction,
): string[] {
	return state === "partial" && coverage.searched.length > 0
		? [t(`${KEY}.noMatchOn`, searchedLists(coverage, t))]
		: [];
}

/** When a customer who is due for a check was last checked, and against what. */
export function lastCheckSentence(
	{ searched }: ListCoverage,
	t: TFunction,
): string {
	return searched.length > 0
		? t(`${KEY}.lastChecked`, { lists: datedNames(searched, t) })
		: t(`${KEY}.notCheckedYet`);
}

/** All there is to say about one customer's last check, read on its own. */
export function screeningWords(
	view: ScreeningView,
	t: TFunction,
	now?: Date,
): ScreeningWords {
	const { due, checking, coverage } = view;
	const badge = badgeText(view, t);
	if (coverage === null || checking) return { badge, details: [] };
	if (due) return { badge, details: [lastCheckSentence(coverage, t)] };
	return {
		badge,
		details: [
			...ownSentences(view, t),
			...noMatchSentences(view, coverage, t),
			...coverageSentences(coverage, t, now),
		],
	};
}

/** The same for a row of the table: which lists were left out, or are old, holds
 * for every row, so it stands once above them. */
export function rowWords(view: ScreeningView, t: TFunction): ScreeningWords {
	return view.due || view.coverage === null
		? screeningWords(view, t)
		: { badge: badgeText(view, t), details: ownSentences(view, t) };
}

/** A check nobody recorded anything about. */
export const NO_CHECK_ON_RECORD = {
	screened_at: null,
	screened_list_version: null,
};

/** What a check went through, for a file someone else reads. */
export function checkedLists(
	check: Pick<CustomerResponse, "screened_at" | "screened_list_version">,
	catalog: ReadonlyArray<CatalogListInfo> | null,
	t: TFunction,
): CheckedLists {
	const stamp = check.screened_list_version;
	const { kind, searched, notSearched } = checkCoverage(stamp, catalog);
	const notKnown = t("common:coverage.listsNotKnown");
	const orNone = (names: string) => names || t("common:coverage.noLists");
	return {
		screened_at: check.screened_at ?? "",
		lists_searched: stamp === null ? notKnown : orNone(datedNames(searched, t)),
		lists_not_searched:
			kind === "unknown" ? notKnown : orNone(listNames(notSearched, t)),
	};
}

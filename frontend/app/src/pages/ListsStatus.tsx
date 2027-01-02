/**
 * What is happening with the lists: on their way, being searched, or why they did
 * not come. What a visitor can do about it (`children`) shows only when there is
 * something to do.
 */
import type { CatalogListInfo } from "@amlfilter/browser";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { listNames } from "../lib/coverageText";
import {
	type BundleErrorKind,
	classifyBundleError,
	userFacingBootError,
} from "./bootErrorMessage";
import type { ListsChange } from "./useScreenLists";

/** The failures of a download, as far as a visitor can tell them apart. */
const NO_ANSWER: ReadonlySet<BundleErrorKind> = new Set([
	"network",
	"timeout",
	"download_failed",
]);

function failureText(
	{ goal, error }: Extract<ListsChange, { kind: "failed" }>,
	t: TFunction,
): string {
	if (NO_ANSWER.has(classifyBundleError(error))) {
		return goal === "more"
			? t("listsChange.notReached")
			: t("common:coverage.newerCopyUnreachable");
	}
	const { title, recovery } = userFacingBootError(error);
	return `${title}. ${recovery}`;
}

interface ListsStatusProps {
	readonly change: ListsChange | null;
	/** The lists this device does not search yet. */
	readonly missing: ReadonlyArray<CatalogListInfo>;
	/** The lists being searched while the answer on the page is an older one. */
	readonly searching?: ReadonlyArray<CatalogListInfo> | undefined;
	readonly children?: ReactNode;
}

export function ListsStatus({
	change,
	missing,
	searching,
	children,
}: ListsStatusProps) {
	const { t } = useTranslation("screen");
	const named = (lists: ReadonlyArray<CatalogListInfo>) => ({
		count: lists.length,
		lists: listNames(lists, t),
	});
	switch (change?.kind) {
		case "loading":
			return (
				<p role="status">
					{t(`listsChange.${change.goal}`, named(missing))}
					{change.percent !== undefined && (
						// Not read aloud: a screen reader would announce every step.
						<span aria-hidden="true">{` ${change.percent}%`}</span>
					)}
				</p>
			);
		case "tooMany":
			return <p role="status">{t("listsChange.tooMany")}</p>;
		case "failed":
			return (
				<>
					<p role="status">{failureText(change, t)}</p>
					{children}
				</>
			);
		default:
			return searching === undefined ? (
				children
			) : (
				<p role="status">{t("results.searchingLists", named(searching))}</p>
			);
	}
}

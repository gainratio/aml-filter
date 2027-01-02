/**
 * The way out of a check that fell short: search the lists it left out, or look
 * for newer copies of the ones it used.
 */
import type { CatalogListInfo } from "@amlfilter/browser";
import { useTranslation } from "react-i18next";
import { formatBytes } from "../lib/formatBytes";
import { downloadBytes, type ListCoverage } from "../lib/listCoverage";

interface SearchAllButtonProps {
	/** How many lists there are; 0 when the catalog could not be read. */
	readonly total: number;
	readonly missing: ReadonlyArray<CatalogListInfo>;
	readonly onClick: () => void;
	readonly disabled?: boolean;
}

/** One tap to search every list, with the size of the download it needs. */
export function SearchAllButton({
	total,
	missing,
	onClick,
	disabled = false,
}: SearchAllButtonProps) {
	const { t } = useTranslation("common");
	return (
		<button
			type="button"
			className="screen-pill"
			onClick={onClick}
			disabled={disabled}
		>
			{total === 0
				? t("coverage.searchAllUnknown")
				: t("coverage.searchAll", {
						count: total,
						size: formatBytes(downloadBytes(missing)),
					})}
		</button>
	);
}

interface CoverageActionsProps {
	readonly coverage: ListCoverage;
	/** False when the last look for newer lists got no answer from the website;
	 * null when that look is talked about already. */
	readonly reachedWebsite: boolean | null;
	readonly onSearchAll: () => void;
	readonly onLookForNewer: () => void;
	readonly disabled?: boolean;
}

export function CoverageActions({
	coverage: { kind, searched, notSearched },
	reachedWebsite,
	onSearchAll,
	onLookForNewer,
	disabled = false,
}: CoverageActionsProps) {
	const { t } = useTranslation("common");
	if (notSearched.length > 0) {
		return (
			<SearchAllButton
				total={searched.length + notSearched.length}
				missing={notSearched}
				onClick={onSearchAll}
				disabled={disabled}
			/>
		);
	}
	if (kind !== "outOfDate") return null;
	return (
		<>
			{reachedWebsite !== null && (
				<p>
					{t(
						reachedWebsite
							? "coverage.noNewerCopy"
							: "coverage.newerCopyUnreachable",
					)}
				</p>
			)}
			<button
				type="button"
				className="screen-pill"
				onClick={onLookForNewer}
				disabled={disabled}
			>
				{t("coverage.lookForNewerCopy")}
			</button>
		</>
	);
}

/**
 * Which lists this device checks customers against, on the pages that show the
 * results of those checks, with the button that adds or refreshes lists. A row
 * can only be as good as the lists behind it, so this stands above the rows.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { listDates, listLimits, listNames } from "../lib/coverageText";
import { checkCoverage } from "../lib/listCoverage";
import { checkForWatchlistUpdates } from "../lib/sync";
import type { LoadedLists } from "../lib/useLoadedLists";
import { type WorkstationHandle, workstation } from "../lib/workstation";
import { userFacingBootError } from "../pages/bootErrorMessage";
import { CoverageActions } from "./CoverageActions";
import { CoverageNote } from "./CoverageNote";

interface ListsInUseProps {
	readonly lists: LoadedLists;
	/** Runs after the lists changed and every customer was checked again. */
	readonly onChanged: () => Promise<void>;
}

export function ListsInUse({ lists, onChanged }: ListsInUseProps) {
	const { t } = useTranslation("common");
	const [working, setWorking] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	if (lists.version === null) return null;

	const change = async (
		apply: (handle: WorkstationHandle) => Promise<unknown>,
	) => {
		setWorking(true);
		setProblem(null);
		try {
			await apply(await workstation());
			await onChanged();
		} catch (error) {
			const { title, recovery } = userFacingBootError(error);
			setProblem(`${title}. ${recovery} ${t("listsInUse.nothingChanged")}`);
		} finally {
			setWorking(false);
		}
	};

	const coverage = checkCoverage(lists.version, lists.catalog);
	const { kind, searched, notSearched } = coverage;
	const names = t("listsInUse.names", {
		count: searched.length,
		lists: listNames(searched, t),
	});
	if (kind === "full") {
		const dates = t("coverage.listDates", { dates: listDates(searched, t) });
		return (
			<div className="text-muted text-sm">
				<p>{`${names} ${dates}`}</p>
				<p>{listLimits(searched, t)}</p>
			</div>
		);
	}
	return (
		<CoverageNote
			coverage={coverage}
			lead={searched.length === 0 ? undefined : names}
		>
			<CoverageActions
				coverage={coverage}
				reachedWebsite={lists.reachedWebsite}
				disabled={working}
				onSearchAll={() =>
					change((handle) =>
						handle.setEnabledLists(
							[...searched, ...notSearched].map(({ id }) => id),
						),
					)
				}
				onLookForNewer={() => change(checkForWatchlistUpdates)}
			/>
			{working && <p role="status">{t("listsInUse.working")}</p>}
			{problem !== null && <p role="alert">{problem}</p>}
		</CoverageNote>
	);
}

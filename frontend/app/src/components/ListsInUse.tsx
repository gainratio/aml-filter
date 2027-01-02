/**
 * Which lists this device checks customers against, above the results of those
 * checks, with the button that adds or refreshes lists. A row can only be as good
 * as the lists behind it, and what holds for every row stands here once.
 */
import { useTranslation } from "react-i18next";
import { checkedAgainst } from "../lib/coverageText";
import { checkCoverage } from "../lib/listCoverage";
import type { LoadedLists } from "../lib/useLoadedLists";
import { CoverageActions } from "./CoverageActions";
import { CoverageNote, FullCheckNote } from "./CoverageNote";
import type { ListsUpdate } from "./useListsUpdate";

interface ListsInUseProps {
	readonly lists: LoadedLists;
	readonly update: ListsUpdate;
}

export function ListsInUse({ lists, update }: ListsInUseProps) {
	const { t } = useTranslation("common");
	if (lists.version === null) return null;
	const coverage = checkCoverage(lists.version, lists.catalog);
	const { kind, searched } = coverage;
	if (kind === "full") return <FullCheckNote lists={searched} />;
	const role = update.working ? "status" : "alert";
	return (
		<CoverageNote
			coverage={coverage}
			lead={searched.length === 0 ? undefined : checkedAgainst(searched, t)}
		>
			<CoverageActions
				coverage={coverage}
				reachedWebsite={lists.reachedWebsite}
				disabled={update.working}
				onSearchAll={() => update.searchAll(coverage)}
				onLookForNewer={update.lookForNewer}
			/>
			{update.message !== null && (
				<p key={role} role={role}>
					{update.message}
				</p>
			)}
		</CoverageNote>
	);
}

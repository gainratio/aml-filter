/**
 * Changes the lists that customers are checked against: adds the ones this
 * device leaves out, or looks for newer copies. Every customer is checked again,
 * so it takes a while, and it can fail. The page has one of these, and every
 * button that needs it shares it, so the same work never starts twice.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ListCoverage } from "../lib/listCoverage";
import { checkForWatchlistUpdates } from "../lib/sync";
import { type WorkstationHandle, workstation } from "../lib/workstation";
import { userFacingBootError } from "../pages/bootErrorMessage";

export interface ListsUpdate {
	readonly working: boolean;
	/** That it is working, or why the last try failed; null without either. */
	readonly message: string | null;
	readonly searchAll: (coverage: ListCoverage) => void;
	readonly lookForNewer: () => void;
}

/** `onDone` runs once the lists changed and every customer was checked again. */
export function useListsUpdate(onDone: () => Promise<void>): ListsUpdate {
	const { t } = useTranslation("common");
	const [working, setWorking] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);

	const update = async (
		apply: (handle: WorkstationHandle) => Promise<unknown>,
	) => {
		setWorking(true);
		setProblem(null);
		try {
			await apply(await workstation());
			await onDone();
		} catch (error) {
			const { title, recovery } = userFacingBootError(error);
			setProblem(`${title}. ${recovery} ${t("listsInUse.nothingChanged")}`);
		} finally {
			setWorking(false);
		}
	};

	return {
		working,
		message: working ? t("listsInUse.working") : problem,
		searchAll: ({ searched, notSearched }) =>
			update((handle) =>
				handle.setEnabledLists(
					[...searched, ...notSearched].map(({ id }) => id),
				),
			),
		lookForNewer: () => update(checkForWatchlistUpdates),
	};
}

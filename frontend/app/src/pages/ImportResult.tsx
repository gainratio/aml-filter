/**
 * What an import did. Whoever was left out stays listed here and can be saved as
 * a file, so that nobody takes them for checked. And the way back: after a wrong
 * answer about the letters or the dates, the import can be undone.
 */
import { useTranslation } from "react-i18next";
import { coverageSentences } from "../lib/coverageText";
import type { ListsInUse } from "../lib/customerScreening";
import type { FinishedImport } from "../lib/imports";
import { checkCoverage } from "../lib/listCoverage";
import { ImportPanel, LeftOutRows } from "./ImportPanel";

interface ImportResultProps {
	readonly finished: FinishedImport;
	/** What customers are checked against now. */
	readonly lists: ListsInUse;
	/** True while it is being undone. */
	readonly busy: boolean;
	readonly onSaveLeftOut: () => void;
	readonly onUndo: () => void;
	readonly onDismiss: () => void;
}

export function ImportResult({
	finished: { fileName, plan, isChecked },
	lists,
	busy,
	onSaveLeftOut,
	onUndo,
	onDismiss,
}: ImportResultProps) {
	const { t } = useTranslation("customers");
	const { accepted, duplicates, leftOut } = plan;
	const isSearched = isChecked && lists.version !== "";
	// The lists are not read yet for a moment after a look at another page.
	const gaps =
		isChecked && lists.version !== null
			? coverageSentences(checkCoverage(lists.version, lists.catalog), t)
			: [];
	const saved = isSearched ? "checked" : "notChecked";
	return (
		<ImportPanel
			title={t("transfer.result.title")}
			fileName={fileName}
			closeLabel={t("transfer.result.dismiss")}
			closeDisabled={busy}
			onClose={onDismiss}
		>
			<p
				className={
					isSearched && gaps.length === 0 ? undefined : "alert alert-warning"
				}
				role="status"
			>
				{[
					t(`transfer.result.${saved}`, { count: accepted.length }),
					...gaps,
					...(isSearched ? [t("transfer.result.inTable")] : []),
					...(duplicates > 0
						? [t("transfer.result.duplicates", { count: duplicates })]
						: []),
				].join(" ")}
			</p>
			{leftOut.length > 0 && (
				<>
					<p className="alert alert-warning">
						{t("transfer.result.leftOut", { count: leftOut.length })}
					</p>
					<LeftOutRows rows={leftOut} />
				</>
			)}
			<div className="transfer-answers">
				{leftOut.length > 0 && (
					<button
						type="button"
						onClick={onSaveLeftOut}
						className="btn btn-primary"
					>
						{t("transfer.result.save", { count: leftOut.length })}
					</button>
				)}
				<button
					type="button"
					onClick={onUndo}
					disabled={busy}
					className="btn btn-secondary"
				>
					{t("transfer.result.undo")}
				</button>
			</div>
			<p className="text-muted text-sm">{t("transfer.result.goesAway")}</p>
		</ImportPanel>
	);
}

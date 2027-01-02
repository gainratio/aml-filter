/**
 * What an import did. Whoever was left out stays listed here and can be saved as
 * a file, so that nobody takes them for checked.
 */
import { useTranslation } from "react-i18next";
import type { FinishedImport } from "../lib/lastImport";
import { ImportPanel, LeftOutRows } from "./ImportPanel";

interface ImportResultProps {
	readonly finished: FinishedImport;
	/** False when the check found no list to go through: all are switched off. */
	readonly hasLists: boolean;
	readonly onSaveLeftOut: () => void;
	readonly onDismiss: () => void;
}

export function ImportResult({
	finished: { fileName, plan, isChecked },
	hasLists,
	onSaveLeftOut,
	onDismiss,
}: ImportResultProps) {
	const { t } = useTranslation("customers");
	const { accepted, duplicates, leftOut } = plan;
	const saved = isChecked && hasLists ? "checked" : "notChecked";
	return (
		<ImportPanel
			title={t("transfer.result.title")}
			fileName={fileName}
			closeLabel={t("transfer.result.dismiss")}
			onClose={onDismiss}
		>
			<p
				className={saved === "checked" ? undefined : "alert alert-warning"}
				role="status"
			>
				{t(`transfer.result.${saved}`, { count: accepted.length })}
				{duplicates > 0 &&
					` ${t("transfer.result.duplicates", { count: duplicates })}`}
			</p>
			{leftOut.length > 0 && (
				<>
					<p className="alert alert-warning">
						{t("transfer.result.leftOut", { count: leftOut.length })}
					</p>
					<LeftOutRows rows={leftOut} />
					<button
						type="button"
						onClick={onSaveLeftOut}
						className="btn btn-primary"
					>
						{t("transfer.result.save", { count: leftOut.length })}
					</button>
					<p className="text-muted text-sm">{t("transfer.result.goesAway")}</p>
				</>
			)}
		</ImportPanel>
	);
}

/** What is left of an import that was undone: nobody, or whoever somebody has
 * already worked on, by name. */
import { useTranslation } from "react-i18next";
import type { UndoneImport } from "../lib/api";
import { ImportPanel, PanelRows } from "./ImportPanel";

interface ImportUndoneProps {
	readonly fileName: string;
	readonly undone: UndoneImport;
	readonly onDismiss: () => void;
}

export function ImportUndone({
	fileName,
	undone: { takenOut, staying },
	onDismiss,
}: ImportUndoneProps) {
	const { t } = useTranslation("customers");
	return (
		<ImportPanel
			title={t("transfer.undone.title")}
			fileName={fileName}
			closeLabel={t("transfer.result.dismiss")}
			onClose={onDismiss}
		>
			<p role="status">{t("transfer.undone.takenOut", { count: takenOut })}</p>
			{staying.length > 0 && (
				<>
					<p className="alert alert-warning">
						{t("transfer.undone.staying", { count: staying.length })}
					</p>
					<PanelRows
						label={t("transfer.undone.stayingTitle")}
						rows={staying.map((customer) => ({
							key: customer.customer_id,
							text: t("transfer.undone.customer", {
								reference: customer.customer_reference,
								name: customer.name,
							}),
						}))}
					/>
				</>
			)}
		</ImportPanel>
	);
}

/** What the preview of an import and its result have in common. */
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import type { LeftOutRow } from "../lib/customerRow";

interface ImportPanelProps {
	readonly title: string;
	readonly fileName: string;
	readonly closeLabel: string;
	readonly closeDisabled?: boolean;
	readonly onClose: () => void;
	readonly children: ReactNode;
}

export function ImportPanel({
	title,
	fileName,
	closeLabel,
	closeDisabled = false,
	onClose,
	children,
}: ImportPanelProps) {
	const titleId = useId();
	return (
		<section
			className="card card-muted transfer-panel"
			aria-labelledby={titleId}
			aria-live="polite"
		>
			<div className="flex-between">
				<div>
					<h2 id={titleId}>{title}</h2>
					<p className="text-muted text-sm">{fileName}</p>
				</div>
				<button
					type="button"
					onClick={onClose}
					className="btn btn-secondary btn-sm"
					disabled={closeDisabled}
				>
					{closeLabel}
				</button>
			</div>
			{children}
		</section>
	);
}

interface PanelRowsProps {
	readonly label: string;
	readonly rows: ReadonlyArray<{ readonly key: string; readonly text: string }>;
}

/** A list in a box that scrolls when it is long. */
export function PanelRows({ label, rows }: PanelRowsProps) {
	return (
		<ul
			className="transfer-rows text-sm"
			aria-label={label}
			aria-live="off"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be in reach of the keyboard
			tabIndex={0}
		>
			{rows.map(({ key, text }) => (
				<li key={key}>{text}</li>
			))}
		</ul>
	);
}

/** Every row that stays out, with the reason. */
export function LeftOutRows({ rows }: { rows: ReadonlyArray<LeftOutRow> }) {
	const { t } = useTranslation("customers");
	return (
		<PanelRows
			label={t("transfer.leftOutTitle")}
			rows={rows.map((row) => ({
				key: String(row.rowNumber),
				text: t(row.name ? "transfer.issue" : "transfer.issueWithoutName", {
					...row,
				}),
			}))}
		/>
	);
}

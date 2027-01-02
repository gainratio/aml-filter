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

/** Every row that stays out, in a box that scrolls when there are many. */
export function LeftOutRows({ rows }: { rows: ReadonlyArray<LeftOutRow> }) {
	const { t } = useTranslation("customers");
	return (
		<ul
			className="transfer-rows text-sm"
			aria-label={t("transfer.leftOutTitle")}
			aria-live="off"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be in reach of the keyboard
			tabIndex={0}
		>
			{rows.map((row) => (
				<li key={row.rowNumber}>
					{t(row.name ? "transfer.issue" : "transfer.issueWithoutName", {
						...row,
					})}
				</li>
			))}
		</ul>
	);
}

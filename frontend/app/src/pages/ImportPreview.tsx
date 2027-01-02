/**
 * What an import would do, before anything is saved: the first customers as
 * they will arrive, and every row that stays out with its reason. Where the
 * file leaves something open, the person answers first.
 */
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CustomerResponse } from "../lib/api";
import { type DateOrder, dateInWords } from "../lib/calendarDate";
import type { CustomerSheet } from "../lib/customerFile";
import {
	buildCustomerImportPreview,
	type DateReading,
	type ImportPlan,
} from "../lib/customerImport";
import type { CustomerImportRow } from "../lib/customerRow";
import { ImportPanel, LeftOutRows } from "./ImportPanel";

/** Enough rows to see that letters, numbers and dates are right. */
const ROWS_SHOWN = 5;
const DATE_ORDERS: ReadonlyArray<DateOrder> = ["dayFirst", "monthFirst"];

/** A file that was read but not imported yet, and the answers about it. */
export interface ImportDraft {
	readonly fileName: string;
	readonly sheet: CustomerSheet;
	readonly lettersConfirmed: boolean;
	readonly dateOrder: DateOrder | null;
}

interface ImportPreviewProps {
	readonly draft: ImportDraft;
	readonly customers: ReadonlyArray<CustomerResponse>;
	readonly busy: boolean;
	readonly onChange: (draft: ImportDraft) => void;
	readonly onLettersWrong: () => void;
	readonly onImport: (plan: ImportPlan) => void;
	readonly onCancel: () => void;
}

export function ImportPreview({
	draft,
	customers,
	busy,
	onChange,
	onLettersWrong,
	onImport,
	onCancel,
}: ImportPreviewProps) {
	const { t } = useTranslation("customers");
	const { fileName, sheet, lettersConfirmed, dateOrder } = draft;
	const { plan, dates, namesToConfirm } = useMemo(
		() => buildCustomerImportPreview(sheet, customers, dateOrder),
		[sheet, customers, dateOrder],
	);
	return (
		<ImportPanel
			title={t("transfer.previewTitle")}
			fileName={fileName}
			closeLabel={t("transfer.cancel")}
			closeDisabled={busy}
			onClose={onCancel}
		>
			{!lettersConfirmed && namesToConfirm.length > 0 ? (
				<LettersQuestion
					names={namesToConfirm}
					onRight={() => onChange({ ...draft, lettersConfirmed: true })}
					onWrong={onLettersWrong}
				/>
			) : (
				<>
					<UnusedColumns sheet={sheet} />
					{dates && (
						<DateQuestion
							dates={dates}
							busy={busy}
							onAnswer={(order) => onChange({ ...draft, dateOrder: order })}
						/>
					)}
					{plan && (
						<Plan
							plan={plan}
							isFirstImport={customers.length === 0}
							busy={busy}
							onImport={() => onImport(plan)}
						/>
					)}
				</>
			)}
		</ImportPanel>
	);
}

interface LettersQuestionProps {
	readonly names: ReadonlyArray<string>;
	readonly onRight: () => void;
	readonly onWrong: () => void;
}

function LettersQuestion({ names, onRight, onWrong }: LettersQuestionProps) {
	const { t } = useTranslation("customers");
	return (
		<>
			<p>{t("transfer.letters.question")}</p>
			<ul className="transfer-names">
				{names.map((name) => (
					<li key={name}>{name}</li>
				))}
			</ul>
			<div className="transfer-answers">
				<button type="button" onClick={onRight} className="btn btn-primary">
					{t("transfer.letters.right")}
				</button>
				<button type="button" onClick={onWrong} className="btn btn-secondary">
					{t("transfer.letters.wrong")}
				</button>
			</div>
		</>
	);
}

/** Half a name is found on no list, so a column "Surname" must not go unnoticed. */
function UnusedColumns({
	sheet: { titles, columns },
}: {
	sheet: CustomerSheet;
}) {
	const { t } = useTranslation("customers");
	return (
		<>
			{columns.isOurExport && <p>{t("transfer.ourExport")}</p>}
			{columns.unused.length > 0 && (
				<p className="alert alert-warning">
					{t("transfer.unused", {
						titles: columns.unused.join(", "),
						name: titles[columns.at.name],
					})}
				</p>
			)}
		</>
	);
}

interface DateQuestionProps {
	readonly dates: DateReading;
	readonly busy: boolean;
	readonly onAnswer: (order: DateOrder) => void;
}

/**
 * Both days that a date like 03/04/1971 can mean. The one that another date in
 * the file proves is chosen already, with that date next to it. It can be a
 * typing mistake, so the person can always say otherwise.
 */
function DateQuestion({ dates, busy, onAnswer }: DateQuestionProps) {
	const { t } = useTranslation("customers");
	const { unclear, proof, order } = dates;
	const label = (choice: DateOrder) => {
		const date = dateInWords(unclear[choice]);
		return choice === proof?.order
			? t("transfer.dateProven", { ...proof, date })
			: date;
	};
	return (
		<fieldset className="transfer-question" disabled={busy}>
			<legend>{t("transfer.dateQuestion", { text: unclear.text })}</legend>
			<div className="transfer-answers">
				{DATE_ORDERS.map((choice) => (
					<label key={choice}>
						<input
							type="radio"
							name="date-order"
							checked={choice === order}
							onChange={() => onAnswer(choice)}
						/>
						{label(choice)}
					</label>
				))}
			</div>
		</fieldset>
	);
}

interface PlanProps {
	readonly plan: ImportPlan;
	readonly isFirstImport: boolean;
	readonly busy: boolean;
	readonly onImport: () => void;
}

function Plan({
	plan: { accepted, duplicates, leftOut },
	isFirstImport,
	busy,
	onImport,
}: PlanProps) {
	const { t } = useTranslation("customers");
	return (
		<>
			<p>
				{[
					t("transfer.ready", { count: accepted.length }),
					t("transfer.duplicates", { count: duplicates }),
					t("transfer.leftOut", { count: leftOut.length }),
				].join(" · ")}
			</p>
			<FirstRows rows={accepted} />
			{leftOut.length > 0 && (
				<>
					<h3>{t("transfer.leftOutTitle")}</h3>
					<LeftOutRows rows={leftOut} />
				</>
			)}
			{isFirstImport && <p>{t("transfer.firstTime")}</p>}
			<button
				type="button"
				onClick={onImport}
				disabled={busy || accepted.length === 0}
				className="btn btn-primary"
			>
				{busy
					? t("transfer.importing")
					: t("transfer.confirm", { count: accepted.length })}
			</button>
		</>
	);
}

function FirstRows({ rows }: { rows: ReadonlyArray<CustomerImportRow> }) {
	const { t } = useTranslation("customers");
	const nothing = t("transfer.nothing");
	if (rows.length === 0) return null;
	return (
		<>
			<p id="transfer-check">{t("transfer.check")}</p>
			<table
				className="table customers-table"
				aria-describedby="transfer-check"
			>
				<thead>
					<tr>
						<th scope="col">{t("list.columns.reference")}</th>
						<th scope="col">{t("list.controls.name")}</th>
						<th scope="col">{t("onboard.fields.country")}</th>
						<th scope="col">{t("onboard.fields.dob")}</th>
					</tr>
				</thead>
				<tbody>
					{rows.slice(0, ROWS_SHOWN).map((row) => (
						<tr key={row.rowNumber}>
							<td data-label={t("list.columns.reference")}>
								{row.customer_reference}
							</td>
							<td data-label={t("list.controls.name")}>{row.name}</td>
							<td data-label={t("onboard.fields.country")}>
								{row.country || nothing}
							</td>
							<td data-label={t("onboard.fields.dob")}>
								{row.dob ? dateInWords(row.dob) : nothing}
							</td>
						</tr>
					))}
				</tbody>
			</table>
			{rows.length > ROWS_SHOWN && (
				<p className="text-muted text-sm">
					{t("transfer.more", { count: rows.length - ROWS_SHOWN })}
				</p>
			)}
		</>
	);
}

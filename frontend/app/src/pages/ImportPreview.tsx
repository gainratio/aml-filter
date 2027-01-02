/**
 * What an import would do, before anything is saved: the first customers as
 * they will arrive, and every row that stays out with its reason. Where the
 * file leaves something open, the person answers first.
 */
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { CustomerResponse } from "../lib/api";
import {
	type DateOrder,
	dateInWords,
	type UnclearDate,
} from "../lib/calendarDate";
import {
	buildCustomerImportPreview,
	type CustomerImportError,
	type CustomerImportPreview,
	type CustomerImportRow,
} from "../lib/customerTransfer";
import type { SheetText } from "../lib/spreadsheetText";

/** Enough rows to see that letters, numbers and dates are right. */
const ROWS_SHOWN = 5;
/** Enough rows to see what is wrong; the next import names the others. */
const LEFT_OUT_SHOWN = 10;
const DATE_ORDERS: ReadonlyArray<DateOrder> = ["dayFirst", "monthFirst"];

/** A file that was read but not imported yet, and the answers about it. */
export interface ImportDraft {
	readonly fileName: string;
	readonly sheet: SheetText;
	readonly lettersConfirmed: boolean;
	readonly dateOrder: DateOrder | null;
}

interface ImportPreviewProps {
	readonly draft: ImportDraft;
	readonly customers: ReadonlyArray<CustomerResponse>;
	readonly busy: boolean;
	readonly onChange: (draft: ImportDraft) => void;
	readonly onLettersWrong: () => void;
	readonly onImport: (preview: CustomerImportPreview) => void;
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
	const preview = useMemo(
		() => buildCustomerImportPreview(sheet, customers, dateOrder),
		[sheet, customers, dateOrder],
	);
	const { guessedNames, unclearDate, provenOrder } = preview;
	const lettersAreClear = lettersConfirmed || guessedNames.length === 0;
	const datesAreClear =
		unclearDate === null || (provenOrder ?? dateOrder) !== null;
	return (
		<section
			className="card card-muted transfer-preview"
			aria-labelledby="transfer-preview-title"
			aria-live="polite"
		>
			<div className="flex-between">
				<div>
					<h2 id="transfer-preview-title">{t("transfer.previewTitle")}</h2>
					<p className="text-muted text-sm">{fileName}</p>
				</div>
				<button
					type="button"
					onClick={onCancel}
					className="btn btn-secondary btn-sm"
					disabled={busy}
				>
					{t("transfer.cancel")}
				</button>
			</div>
			{!lettersAreClear && (
				<LettersQuestion
					names={guessedNames}
					onRight={() => onChange({ ...draft, lettersConfirmed: true })}
					onWrong={onLettersWrong}
				/>
			)}
			{lettersAreClear && unclearDate !== null && (
				<DateReading
					unclear={unclearDate}
					proven={provenOrder}
					answer={dateOrder}
					onAnswer={(order) => onChange({ ...draft, dateOrder: order })}
				/>
			)}
			{lettersAreClear && datesAreClear && (
				<>
					<p>
						{[
							t("transfer.ready", { count: preview.accepted.length }),
							t("transfer.duplicates", { count: preview.duplicates }),
							t("transfer.leftOut", { count: preview.leftOut.length }),
						].join(" · ")}
					</p>
					<FirstRows rows={preview.accepted} />
					<LeftOutRows rows={preview.leftOut} />
					<button
						type="button"
						onClick={() => onImport(preview)}
						disabled={busy || preview.accepted.length === 0}
						className="btn btn-primary"
					>
						{busy
							? t("transfer.importing")
							: t("transfer.confirm", { count: preview.accepted.length })}
					</button>
				</>
			)}
		</section>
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

interface DateReadingProps {
	readonly unclear: UnclearDate;
	readonly proven: DateOrder | null;
	readonly answer: DateOrder | null;
	readonly onAnswer: (order: DateOrder) => void;
}

/**
 * How dates like 03/04/1971 are read in this file: the sentence when its other
 * dates prove it, or else the question. That stays open above the rows, so that
 * a wrong answer can be changed.
 */
function DateReading({ unclear, proven, answer, onAnswer }: DateReadingProps) {
	const { t } = useTranslation("customers");
	const { text } = unclear;
	if (proven !== null) {
		const date = dateInWords(unclear[proven]);
		return <p>{t(`transfer.datesRead.${proven}`, { text, date })}</p>;
	}
	return (
		<fieldset className="transfer-question">
			<legend>{t("transfer.dateQuestion", { text })}</legend>
			<div className="transfer-answers">
				{DATE_ORDERS.map((order) => (
					<label key={order}>
						<input
							type="radio"
							name="date-order"
							checked={answer === order}
							onChange={() => onAnswer(order)}
						/>
						{dateInWords(unclear[order])}
					</label>
				))}
			</div>
		</fieldset>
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
			<More count={rows.length - ROWS_SHOWN} />
		</>
	);
}

function LeftOutRows({ rows }: { rows: ReadonlyArray<CustomerImportError> }) {
	const { t } = useTranslation("customers");
	if (rows.length === 0) return null;
	return (
		<>
			<h3>{t("transfer.leftOutTitle")}</h3>
			<ul className="text-sm">
				{rows.slice(0, LEFT_OUT_SHOWN).map((row) => (
					<li key={row.rowNumber}>
						{t(row.name ? "transfer.issue" : "transfer.issueWithoutName", {
							...row,
						})}
					</li>
				))}
			</ul>
			<More count={rows.length - LEFT_OUT_SHOWN} />
		</>
	);
}

function More({ count }: { count: number }) {
	const { t } = useTranslation("customers");
	return count > 0 ? (
		<p className="text-muted text-sm">{t("transfer.more", { count })}</p>
	) : null;
}

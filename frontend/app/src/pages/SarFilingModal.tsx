/**
 * Native `<dialog>` modal for preparing and filing a FinCEN-aligned
 * Suspicious Activity Report (SAR) from a sanctions match.
 */

import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
	CheckedLists,
	CreateSarPayload,
	ReviewMatch,
	SarActivityCategory,
} from "../lib/api";
import { dayText, todayHere } from "../lib/listAge";
import { listName, sarActivityLabel } from "../lib/plainLabels";

const REVIEW_NAMESPACES = ["review", "common"] as const;

const ACTIVITY_CATEGORIES: SarActivityCategory[] = [
	"SANCTIONS_HIT",
	"TERRORIST_FINANCING",
	"EVASION_ATTEMPT",
	"STRUCTURING",
	"OTHER",
];

/** Who and what the report is about, with a stand-in for what a match lacks. */
function subjectOf(match: ReviewMatch) {
	const reference = match.customer_reference ?? match.match_id;
	return {
		customer_reference: reference,
		subject_name: match.customer_name ?? reference,
		sanctioned_name: match.sanctioned_name,
		ofac_entity_id: match.ofac_entity_id ?? match.sanctioned_name,
	};
}

/** What the app knows, in sentences. Where it happened, and why it is
 * suspicious, only the person who writes the report can say. */
function suggestedNarrative(
	match: ReviewMatch,
	lastCheck: CheckedLists,
	t: TFunction,
): string {
	return [
		t("sarModal.draft.who", subjectOf(match)),
		t("sarModal.draft.what", {
			...subjectOf(match),
			list: listName(match.source_list, t),
			score: (match.match_score * 100).toFixed(1),
		}),
		t("sarModal.draft.when", {
			...lastCheck,
			date: dayText(match.detected_at) ?? match.detected_at,
		}),
		t("sarModal.draft.where"),
		t("sarModal.draft.why"),
	].join("\n");
}

/** Enough to show the whole suggested text on a computer, with its [brackets]. */
const NARRATIVE_ROWS = 9;

interface SarFilingModalProps {
	match: ReviewMatch | null;
	/** What the customer's last check covered, for the report to state. */
	lastCheck: CheckedLists;
	defaultOfficer?: string;
	onClose: () => void;
	onSubmit: (payload: CreateSarPayload) => Promise<void>;
}

interface FormErrors {
	institution?: string;
	officer?: string;
	email?: string;
	narrative?: string;
}

export function SarFilingModal({
	match,
	lastCheck,
	defaultOfficer = "",
	onClose,
	onSubmit,
}: SarFilingModalProps) {
	const { t } = useTranslation(REVIEW_NAMESPACES);
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const [institution, setInstitution] = useState("GainRatio Compliance Ops");
	const [officer, setOfficer] = useState(defaultOfficer);
	const [email, setEmail] = useState("compliance@institution.example");
	const [category, setCategory] =
		useState<SarActivityCategory>("SANCTIONS_HIT");
	const [amount, setAmount] = useState("");
	const [startDate, setStartDate] = useState(todayHere);
	// Null until the officer types: the suggested text then still follows the
	// facts, which can arrive after the form has opened.
	const [editedNarrative, setEditedNarrative] = useState<string | null>(null);
	const [errors, setErrors] = useState<FormErrors>({});
	const [submitting, setSubmitting] = useState(false);

	useEffect(() => {
		if (!match) return;
		setEditedNarrative(null);
		if (defaultOfficer) setOfficer(defaultOfficer);
		setErrors({});
		const el = dialogRef.current;
		if (!el) return;
		if (typeof el.showModal === "function" && !el.open) {
			el.showModal();
		} else {
			el.setAttribute("open", "");
		}
	}, [match, defaultOfficer]);

	if (!match) return null;

	const narrative = editedNarrative ?? suggestedNarrative(match, lastCheck, t);

	const validate = (): FormErrors => {
		const next: FormErrors = {};
		if (!institution.trim())
			next.institution = t("sarModal.errors.institution");
		if (!officer.trim()) next.officer = t("sarModal.errors.officer");
		if (!email.includes("@")) next.email = t("sarModal.errors.email");
		if (narrative.trim().length < 30)
			next.narrative = t("sarModal.errors.narrative");
		setErrors(next);
		return next;
	};

	const handleSave = async (status: "DRAFT" | "FILED") => {
		if (Object.keys(validate()).length > 0) return;
		setSubmitting(true);
		try {
			await onSubmit({
				match_id: match.match_id,
				customer_id: match.customer_id,
				...subjectOf(match),
				source_list: match.source_list,
				match_score: match.match_score,
				activity_category: category,
				suspicious_amount_usd: amount.trim() || null,
				activity_start_date: startDate.trim() || null,
				institution_name: institution,
				filing_officer: officer,
				contact_email: email,
				narrative,
				last_check: lastCheck,
				status,
			});
			onClose();
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<dialog
			ref={dialogRef}
			className="sar-dialog"
			aria-labelledby="sar-dialog-title"
			onCancel={onClose}
		>
			<div className="sar-dialog__header">
				<div>
					<h2 id="sar-dialog-title" className="sar-dialog__title">
						{t("sarModal.title")}
					</h2>
					<p className="text-muted text-sm mb-0">{t("sarModal.subtitle")}</p>
				</div>
				<button
					type="button"
					className="btn btn-secondary btn-sm"
					onClick={onClose}
				>
					{t("sarModal.cancel")}
				</button>
			</div>

			<fieldset className="sar-fieldset">
				<legend>{t("sarModal.subjectLegend")}</legend>
				<div className="sar-subject-summary">
					<div>
						<span className="form-label">{t("sarModal.subjectCustomer")}</span>
						<strong>{match.customer_reference}</strong> — {match.customer_name}
					</div>
					<div>
						<span className="form-label">{t("sarModal.matchedEntity")}</span>
						<strong>{match.sanctioned_name}</strong> (
						{listName(match.source_list, t)})
					</div>
					<div>
						<span className="form-label">{t("sarModal.matchStrength")}</span>
						<strong>{(match.match_score * 100).toFixed(1)}%</strong>
					</div>
				</div>
			</fieldset>

			<fieldset className="sar-fieldset">
				<legend>{t("sarModal.institutionLegend")}</legend>
				<div className="form-grid">
					<div>
						<label htmlFor="sar-institution" className="form-label">
							{t("sarModal.institutionLabel")}
						</label>
						<input
							id="sar-institution"
							type="text"
							className="form-input"
							value={institution}
							aria-invalid={Boolean(errors.institution)}
							onChange={(e) => setInstitution(e.target.value)}
						/>
						{errors.institution && (
							<p className="form-error">{errors.institution}</p>
						)}
					</div>
					<div>
						<label htmlFor="sar-officer" className="form-label">
							{t("sarModal.officerLabel")}
						</label>
						<input
							id="sar-officer"
							type="text"
							className="form-input"
							value={officer}
							aria-invalid={Boolean(errors.officer)}
							onChange={(e) => setOfficer(e.target.value)}
						/>
						{errors.officer && <p className="form-error">{errors.officer}</p>}
					</div>
					<div>
						<label htmlFor="sar-email" className="form-label">
							{t("sarModal.emailLabel")}
						</label>
						<input
							id="sar-email"
							type="email"
							className="form-input"
							value={email}
							aria-invalid={Boolean(errors.email)}
							onChange={(e) => setEmail(e.target.value)}
						/>
						{errors.email && <p className="form-error">{errors.email}</p>}
					</div>
					<div>
						<label htmlFor="sar-category" className="form-label">
							{t("sarModal.categoryLabel")}
						</label>
						<select
							id="sar-category"
							className="form-select"
							value={category}
							onChange={(e) =>
								setCategory(e.target.value as SarActivityCategory)
							}
						>
							{ACTIVITY_CATEGORIES.map((cat) => (
								<option key={cat} value={cat}>
									{sarActivityLabel(cat, t)}
								</option>
							))}
						</select>
					</div>
					<div>
						<label htmlFor="sar-amount" className="form-label">
							{t("sarModal.amountLabel")}
						</label>
						<input
							id="sar-amount"
							type="text"
							inputMode="decimal"
							className="form-input"
							placeholder={t("sarModal.amountPlaceholder")}
							value={amount}
							onChange={(e) => setAmount(e.target.value)}
						/>
					</div>
					<div>
						<label htmlFor="sar-date" className="form-label">
							{t("sarModal.startDateLabel")}
						</label>
						<input
							id="sar-date"
							type="date"
							className="form-input"
							value={startDate}
							onChange={(e) => setStartDate(e.target.value)}
						/>
					</div>
				</div>
			</fieldset>

			<fieldset className="sar-fieldset">
				<legend>{t("sarModal.narrativeLegend")}</legend>
				<label htmlFor="sar-narrative" className="form-label">
					{t("sarModal.narrativeLabel")}
				</label>
				<p className="text-xs text-muted mt-0 mb-sm">
					{t("sarModal.narrativeHint")}
				</p>
				<textarea
					id="sar-narrative"
					rows={NARRATIVE_ROWS}
					className="form-input sar-textarea"
					value={narrative}
					aria-invalid={Boolean(errors.narrative)}
					onChange={(e) => setEditedNarrative(e.target.value)}
				/>
				{errors.narrative && <p className="form-error">{errors.narrative}</p>}
			</fieldset>

			<div className="sar-dialog__actions">
				<button
					type="button"
					className="btn btn-secondary"
					disabled={submitting}
					onClick={() => handleSave("DRAFT")}
				>
					{t("sarModal.saveDraft")}
				</button>
				<button
					type="button"
					className="btn btn-danger"
					disabled={submitting}
					onClick={() => handleSave("FILED")}
				>
					{t("sarModal.submitReport")}
				</button>
			</div>
		</dialog>
	);
}

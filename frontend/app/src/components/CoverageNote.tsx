/**
 * Says what a check covered, and above all what it did not. A warning carries its
 * own words and icon, so the message never hangs on a colour.
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
	checkedAgainst,
	coverageSentences,
	listDates,
	listLimits,
} from "../lib/coverageText";
import type { CoveredList, ListCoverage } from "../lib/listCoverage";

interface WarningNoteProps {
	readonly title: string;
	readonly sentences: ReadonlyArray<string>;
	/** The way to fix it, usually a button. */
	readonly children?: ReactNode;
}

export function WarningNote({ title, sentences, children }: WarningNoteProps) {
	return (
		<div className="coverage-note">
			<p className="coverage-note__title">
				<span aria-hidden="true">⚠ </span>
				{title}
			</p>
			{sentences.map((sentence) => (
				<p key={sentence}>{sentence}</p>
			))}
			{children}
		</div>
	);
}

interface CoverageNoteProps extends Pick<WarningNoteProps, "children"> {
	readonly coverage: ListCoverage;
	/** What the check did find, said before what it left out. */
	readonly lead?: string | undefined;
}

export function CoverageNote({ coverage, lead, children }: CoverageNoteProps) {
	const { t } = useTranslation("common");
	if (coverage.kind === "full") return null;
	const sentences = coverageSentences(coverage, t);
	return (
		<WarningNote
			title={t(`coverage.title.${coverage.kind}`)}
			sentences={lead === undefined ? sentences : [lead, ...sentences]}
		>
			{children}
		</WarningNote>
	);
}

interface FullCheckNoteProps {
	readonly lists: ReadonlyArray<CoveredList>;
}

/** After a full check: the lists, how new our copies are, and what they leave out. */
export function FullCheckNote({ lists }: FullCheckNoteProps) {
	const { t } = useTranslation("common");
	const dates = t("coverage.listDates", { dates: listDates(lists, t) });
	return (
		<div className="text-muted text-sm mb-sm">
			<p>{`${checkedAgainst(lists, t)} ${dates}`}</p>
			<p>{listLimits(lists, t)}</p>
		</div>
	);
}

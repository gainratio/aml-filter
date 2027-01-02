/**
 * Says what a check did not cover. It carries its own words and icon, so the
 * message never hangs on a colour. A full check has nothing to say here.
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { coverageSentences } from "../lib/coverageText";
import type { ListCoverage } from "../lib/listCoverage";

interface CoverageNoteProps {
	readonly coverage: ListCoverage;
	/** What the check did find, said before what it left out. */
	readonly lead?: string | undefined;
	/** The way to fix it, usually a button. */
	readonly children?: ReactNode;
}

export function CoverageNote({ coverage, lead, children }: CoverageNoteProps) {
	const { t } = useTranslation("common");
	if (coverage.kind === "full") return null;
	const sentences = coverageSentences(coverage, t);
	if (lead !== undefined) sentences.unshift(lead);
	return (
		<div className="coverage-note">
			<p className="coverage-note__title">
				<span aria-hidden="true">⚠ </span>
				{t(`coverage.title.${coverage.kind}`)}
			</p>
			{sentences.map((sentence) => (
				<p key={sentence}>{sentence}</p>
			))}
			{children}
		</div>
	);
}

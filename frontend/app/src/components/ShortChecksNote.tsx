/**
 * Above the review board: how many customers had no full check, and why. The
 * board lists matches, so a customer without one is simply not on it, and an
 * empty board would otherwise read as "nobody is on any list".
 */
import type { CatalogListInfo } from "@amlfilter/browser";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { CustomerResponse } from "../lib/api";
import { coverageSentences } from "../lib/coverageText";
import { checkCoverage } from "../lib/listCoverage";
import { WarningNote } from "./CoverageNote";

interface ShortChecksNoteProps {
	readonly customers: ReadonlyArray<CustomerResponse>;
	/** Every list the website offers; null when that could not be read. */
	readonly catalog: ReadonlyArray<CatalogListInfo> | null;
}

export function ShortChecksNote({ customers, catalog }: ShortChecksNoteProps) {
	const { t } = useTranslation("review");
	const short = customers
		.map((customer) => checkCoverage(customer.screened_list_version, catalog))
		.filter(({ kind }) => kind !== "full");
	if (short.length === 0) return null;
	const reasons = new Set(
		short.flatMap((coverage) => coverageSentences(coverage, t)),
	);
	const count = { short: short.length, total: customers.length };
	return (
		<WarningNote
			title={t("common:coverage.title.partial")}
			sentences={[t("shortChecks.count", count), ...reasons]}
		>
			<Link to="/customers">{t("shortChecks.link")}</Link>
		</WarningNote>
	);
}

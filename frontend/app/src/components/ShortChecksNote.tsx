/**
 * Above the review board: what the checks behind it covered, how many customers
 * had no full one, and why, and how many have more matches than we show. The
 * board lists matches, so a customer without one is simply not on it, and an
 * empty board would otherwise read as "nobody is on any list".
 */
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { CustomerResponse } from "../lib/api";
import { useIsChecking } from "../lib/checking";
import { coverageSentences } from "../lib/coverageText";
import { type CustomerBook, dueCustomers } from "../lib/customerBook";
import { isDue } from "../lib/customerScreening";
import { checkCoverage } from "../lib/listCoverage";
import { lastCheckSentence } from "../lib/screeningWords";
import { FullCheckNote, WarningNote } from "./CoverageNote";

interface ShortChecksNoteProps {
	readonly book: CustomerBook;
}

/** Why the customer's last check was not a full one; nothing when it was. */
function whatIsMissing(
	{ screened_list_version: stamp }: CustomerResponse,
	{ catalog, version }: CustomerBook,
	t: TFunction,
): string[] {
	const coverage = checkCoverage(stamp, catalog);
	return isDue(stamp, version)
		? [lastCheckSentence(coverage, t)]
		: coverageSentences(coverage, t);
}

export function ShortChecksNote({ book }: ShortChecksNoteProps) {
	const { t } = useTranslation(["review", "customers"]);
	const checking = useIsChecking();
	// A check that is running says so itself, and puts right whoever is due.
	const short = book.customers
		.filter((c) => !(checking && isDue(c.screened_list_version, book.version)))
		.map((customer) => whatIsMissing(customer, book, t))
		.filter((reasons) => reasons.length > 0);
	const more = book.customers.filter((c) => c.matches_left_out > 0).length;
	const count = { short: short.length, total: book.customers.length };
	const inUse = checkCoverage(book.version, book.catalog);
	const allFull =
		inUse.kind === "full" && count.total > 0 && dueCustomers(book) === 0;
	return (
		<>
			{short.length + more > 0 && (
				<WarningNote
					title={t(
						short.length > 0
							? "common:coverage.title.partial"
							: "shortChecks.moreTitle",
					)}
					sentences={[
						...(short.length > 0 ? [t("shortChecks.count", count)] : []),
						...new Set(short.flat()),
						...(more > 0 ? [t("shortChecks.more", { count: more })] : []),
					]}
				>
					<Link to="/customers">{t("shortChecks.link")}</Link>
				</WarningNote>
			)}
			{allFull && <FullCheckNote lists={inUse.searched} />}
		</>
	);
}

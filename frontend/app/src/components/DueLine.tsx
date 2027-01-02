/**
 * For a page that starts no check: how many customers are due for one, and where
 * it starts. Reads that once, each time it is mounted.
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
	dueCustomers,
	EMPTY_BOOK,
	readCustomerBook,
} from "../lib/customerBook";

export function DueLine() {
	const { t } = useTranslation("settings");
	const [book, setBook] = useState(EMPTY_BOOK);

	useEffect(() => {
		readCustomerBook().then(setBook, (error: unknown) => {
			console.warn("could not read who is due for a check:", error);
		});
	}, []);

	const count = dueCustomers(book);
	if (count === 0) return null;
	return (
		<p className="alert card-muted text-sm">
			{t("due.notice", { count })} <Link to="/customers">{t("due.link")}</Link>
		</p>
	);
}

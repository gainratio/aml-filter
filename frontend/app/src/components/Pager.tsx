/** Which part of a long list is on the screen, and the way to the rest of it. */
import { useTranslation } from "react-i18next";

interface PagerProps {
	/** The first page is 0. */
	readonly page: number;
	readonly perPage: number;
	readonly total: number;
	readonly onTurn: (page: number) => void;
}

export function Pager({ page, perPage, total, onTurn }: PagerProps) {
	const { t } = useTranslation("review");
	if (total <= perPage) return null;
	const before = page * perPage;
	const last = Math.min(before + perPage, total);
	return (
		<nav className="pager" aria-label={t("pager.label")}>
			<button
				type="button"
				className="btn btn-secondary btn-sm"
				disabled={page === 0}
				onClick={() => onTurn(page - 1)}
			>
				{t("pager.previous")}
			</button>
			<span>{t("pager.range", { first: before + 1, last, total })}</span>
			<button
				type="button"
				className="btn btn-secondary btn-sm"
				disabled={last === total}
				onClick={() => onTurn(page + 1)}
			>
				{t("pager.next")}
			</button>
		</nav>
	);
}

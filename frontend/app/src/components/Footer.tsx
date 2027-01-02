/**
 * Small footer shared by the landing and the in-browser screening page. Says who
 * publishes the lists, and that this is not legal advice, so nobody mistakes it
 * for unattributed data or a compliance guarantee.
 */
import { useTranslation } from "react-i18next";

export function Footer() {
	const { t } = useTranslation("common");
	return (
		<footer className="screen-footer">
			<p className="screen-footer__line">{t("demoFooter.sources")}</p>
			<nav className="screen-footer__nav" aria-label="Guides">
				<a className="screen-footer__link" href="/ofac-check/">
					OFAC check
				</a>
				<a className="screen-footer__link" href="/sanctions-screening/">
					Sanctions screening
				</a>
				<a
					className="screen-footer__link"
					href="/sanctions-screening-without-uploading-data/"
				>
					Without upload
				</a>
				<a className="screen-footer__link" href="/eu-sanctions-list/">
					EU, UN and UK lists
				</a>
				<a className="screen-footer__link" href="/trust/">
					Trust and verification
				</a>
				<a
					className="screen-footer__link"
					href="https://open-source.gainratio.com/"
				>
					{t("demoFooter.openSourceHub")}
				</a>
			</nav>
		</footer>
	);
}

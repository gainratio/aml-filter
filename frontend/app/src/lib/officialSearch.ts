/**
 * Where each list's own publisher looks a name up: the way out when our copy is
 * old and there is no newer one. Each page was opened in a browser on 1 January
 * 2027 and has a search box for names.
 */
export const OFFICIAL_SEARCH: Readonly<Record<string, string>> = {
	OFAC_SDN: "https://sanctionssearch.ofac.treas.gov/",
	EU_CONSOLIDATED: "https://www.sanctionsmap.eu/",
	UN_CONSOLIDATED: "https://search.sanctions.un.org/",
	UK_OFSI: "https://search-uk-sanctions-list.service.gov.uk/",
};

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { listCoverage } from "../lib/listCoverage";
import { OFFICIAL_SEARCH } from "../lib/officialSearch";
import common from "../locales/en/common.json";
import { publishedList } from "../test/lists";
import { CoverageActions } from "./CoverageActions";

const TODAY = new Date("2027-01-01T18:00:00Z");
const LISTS = [
	publishedList("OFAC_SDN", "2027-01-01"),
	publishedList("UN_CONSOLIDATED", "2026-12-20"),
	publishedList("EU_CONSOLIDATED", "2026-06-19"),
	publishedList("UK_OFSI", "2027-01-01"),
];

function renderForOldLists(reachedWebsite: boolean): void {
	const versions = Object.fromEntries(LISTS.map((l) => [l.id, l.version]));
	render(
		<CoverageActions
			coverage={listCoverage(versions, LISTS, TODAY)}
			reachedWebsite={reachedWebsite}
			onSearchAll={vi.fn()}
			onLookForNewer={vi.fn()}
		/>,
	);
}

describe("CoverageActions — when our copy of a list is old", () => {
	it("leads to the official search page of each old list, in a new tab", () => {
		renderForOldLists(true);
		expect(
			screen.getByText(/Look the name up on the official list too/),
		).toBeVisible();
		const links = screen.getAllByRole("link");
		expect(links.map((link) => link.textContent)).toEqual([
			"UN search page",
			"EU search page",
		]);
		expect(links.map((link) => link.getAttribute("href"))).toEqual([
			"https://search.sanctions.un.org/",
			"https://www.sanctionsmap.eu/",
		]);
		for (const link of links) {
			expect(link).toHaveAttribute("target", "_blank");
			expect(link).toHaveAttribute("rel", "noopener noreferrer");
		}
	});

	it("blames the connection, not the list, when our website did not answer", () => {
		renderForOldLists(false);
		expect(screen.getByText(/You may be offline/)).toBeVisible();
		expect(screen.queryByRole("link")).toBeNull();
	});

	it("knows the official page of every list the app has", () => {
		expect(Object.keys(OFFICIAL_SEARCH).sort()).toEqual(
			Object.keys(common.labels.listShort).sort(),
		);
	});
});

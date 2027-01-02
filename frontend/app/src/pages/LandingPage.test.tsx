import type { CatalogListInfo } from "@amlfilter/browser";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { DEMO_STATS } from "../generated/landing-stats";
import { type CatalogSource, LandingPage } from "./LandingPage";

// The public marketing landing at "/". No backend, no auth, no model: the only
// live read is the verified signed catalog (list ids, titles, entry counts),
// injected here as a stub so no test touches the network. Wrapped in a router
// because the CTAs are react-router <Link>s.
function stubSource(
	lists: Promise<ReadonlyArray<CatalogListInfo>> = new Promise(() => {}),
) {
	return {
		catalogLists: vi.fn(() => lists),
		dispose: vi.fn(() => Promise.resolve()),
	} satisfies CatalogSource;
}

function renderPage(source: CatalogSource = stubSource()) {
	return render(
		<MemoryRouter>
			<LandingPage catalogSource={() => source} />
		</MemoryRouter>,
	);
}

/** An instant in the middle of a day, so that it is that day in any time zone. */
function noon(year: number, month: number, day: number): string {
	return new Date(year, month - 1, day, 12).toISOString();
}

function list(
	id: string,
	title: string,
	entitiesCount: number,
	fetchedAt = noon(2027, 1, 1),
) {
	return { id, title, entitiesCount, fetchedAt } as CatalogListInfo;
}

const LIVE_LISTS = [
	list("OFAC_SDN", "OFAC SDN", 18_000),
	list("EU_CONSOLIDATED", "EU consolidated", 5_000, noon(2026, 12, 29)),
	list("UN_CONSOLIDATED", "UN consolidated", 1_000),
	list("UK_OFSI", "UK sanctions", 8_325),
];

const FALLBACK =
	"Four sanctions lists: US OFAC, EU, UN and the UK Sanctions List";

describe("LandingPage", () => {
	it("renders the hero headline and lede", () => {
		renderPage();
		expect(
			screen.getByRole("heading", {
				level: 1,
				name: /check a name against the sanctions lists/i,
			}),
		).toBeInTheDocument();
		// The lede states the privacy promise: nothing typed leaves the device.
		expect(screen.getByText(/nothing you type leaves/i)).toBeInTheDocument();
	});

	it("adds no second main region to the page around it", () => {
		// The app frame (Layout) already is the page's <main>. With two of them a
		// screen reader cannot tell where the content starts.
		renderPage();
		expect(screen.queryByRole("main")).toBeNull();
	});

	it("says what the first search costs", () => {
		const { container } = renderPage();
		const note = container.querySelector(".landing__footnote");
		expect(note).toHaveTextContent(/first search downloads about 80 MB/i);
		// "Usually": when a list has changed, a later visit downloads that part.
		expect(note).toHaveTextContent(/usually opens in seconds/i);
	});

	it("tells a phone user before the buttons that the search starts with one list", () => {
		// Nobody may find out afterwards that three lists were not searched.
		renderPage();
		const note = screen.getByText(/on a phone.*starts with the US list/i);
		expect(note).toHaveTextContent(/one tap adds the EU, UN and UK lists/i);
		const button = screen.getByRole("link", { name: /check a name now/i });
		expect(note.compareDocumentPosition(button)).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING,
		);
	});

	it("says what a result does not prove, and that it does not meet a legal obligation", () => {
		renderPage();
		const limits = screen.getByText(/made for small businesses/i);
		expect(limits).toHaveTextContent(
			/find nothing, the person may still be on a list/i,
		);
		expect(limits).toHaveTextContent(/someone else with the same name/i);
		expect(limits).toHaveTextContent(/not legal advice/i);
		expect(limits).toHaveTextContent(/not a compliance product/i);
		expect(limits).toHaveTextContent(
			/the law may ask for more, so don't rely on it to meet a legal obligation/i,
		);
	});

	it("says the person in the example is made up, and what to do about a real one", () => {
		// The card names someone as "on the US list". Nobody real may be shown that
		// way; tests/e2e-bundle/bundle-boot.spec.ts holds the card to what the app
		// answers for this name on the made-up sample list.
		renderPage();
		const example = screen.getByRole("figure");
		expect(example).toHaveTextContent(/made-up person, not on the real lists/i);
		expect(example).toHaveTextContent("Fakovich");
		expect(example).toHaveTextContent(/get advice before you do business/i);
	});

	it("links the primary CTA to in-browser screening at /screen", () => {
		renderPage();
		const cta = screen.getByRole("link", { name: /check a name now/i });
		expect(cta).toHaveAttribute("href", "/screen");
	});

	it("links the secondary CTA to the customer records", () => {
		renderPage();
		const cta = screen.getByRole("link", { name: /check your customer list/i });
		expect(cta).toHaveAttribute("href", "/customers");
	});

	it("renders the metrics band with KPI numbers derived from the source files", () => {
		renderPage();
		const band = screen.getByRole("region", { name: /metrics/i });
		expect(within(band).getByText("$0")).toBeInTheDocument();
		expect(within(band).getByText("names sent to us")).toBeInTheDocument();
		// The download size follows the GENERATED single source of truth (the ONNX
		// file), not a literal.
		const how = screen.getByRole("region", { name: /how it works/i });
		expect(how).toHaveTextContent(`a ${DEMO_STATS.modelSizeMb} MB program`);
	});

	it("states the live catalog's entry total and list names once it is read", async () => {
		renderPage(stubSource(Promise.resolve(LIVE_LISTS)));
		const band = screen.getByRole("region", { name: /metrics/i });
		expect(await within(band).findByText("32,325")).toBeInTheDocument();
		expect(
			within(band).getByText("entries on 4 sanctions lists"),
		).toBeInTheDocument();
		expect(
			within(band).getByText("US OFAC · EU · UN · UK Sanctions List"),
		).toBeInTheDocument();
	});

	it("dates the lists by the oldest of the copies", async () => {
		renderPage(stubSource(Promise.resolve(LIVE_LISTS)));
		const band = screen.getByRole("region", { name: /metrics/i });
		expect(
			await within(band).findByText("as of 29 December 2026"),
		).toBeInTheDocument();
	});

	it("gives no date when one of the copies has none that can be read", async () => {
		const undated = list("UK_OFSI", "UK sanctions", 8_325, "no date");
		renderPage(stubSource(Promise.resolve([...LIVE_LISTS, undated])));
		const band = screen.getByRole("region", { name: /metrics/i });
		await within(band).findByText("40,650");
		expect(within(band).queryByText(/as of/i)).toBeNull();
	});

	it("shows a number-free list statement while the catalog is loading", () => {
		renderPage();
		const band = screen.getByRole("region", { name: /metrics/i });
		expect(within(band).getByText(FALLBACK)).toBeInTheDocument();
		// No fabricated count: the old fixture number must not appear.
		expect(within(band).queryByText("8")).toBeNull();
		expect(within(band).queryByText(/demo list/i)).toBeNull();
	});

	it("keeps the number-free statement when the catalog read fails", async () => {
		const source = stubSource(Promise.reject(new Error("offline")));
		renderPage(source);
		await waitFor(() => expect(source.catalogLists).toHaveBeenCalled());
		const band = screen.getByRole("region", { name: /metrics/i });
		expect(await within(band).findByText(FALLBACK)).toBeInTheDocument();
		expect(within(band).queryByText(/entries on/i)).toBeNull();
	});

	it("disposes the catalog runtime when the landing unmounts", () => {
		const source = stubSource();
		const { unmount } = renderPage(source);
		unmount();
		expect(source.dispose).toHaveBeenCalledTimes(1);
	});

	it("never calls the live product a demo", async () => {
		const { container } = renderPage(stubSource(Promise.resolve(LIVE_LISTS)));
		await screen.findByText("32,325");
		expect(container.textContent).not.toMatch(/\bdemo\b/i);
	});

	it("renders the three 'why' cards", () => {
		renderPage();
		const why = screen.getByRole("region", { name: /why/i });
		expect(
			within(why).getByText("We never see your customers' names"),
		).toBeInTheDocument();
		expect(
			within(why).getByText("It looks for other spellings too"),
		).toBeInTheDocument();
		expect(
			within(why).getByText(
				"If a list is damaged, the app stops and tells you",
			),
		).toBeInTheDocument();
	});

	it("does not promise the app keeps working with no network", () => {
		// The claim this guards: AML-Filter screens IN THE TAB (true) but is not
		// an offline app (false until a service worker exists). The page must say
		// so rather than implying a cached list means offline use.
		renderPage();
		expect(screen.queryByText(/with no network at all/i)).toBeNull();
		expect(screen.getByText(/you need to be online/i)).toBeInTheDocument();
	});

	it("says that a search can miss a spelling", () => {
		renderPage();
		const why = screen.getByRole("region", { name: /why/i });
		expect(
			within(why).getByText(/no search finds every spelling/i),
		).toBeInTheDocument();
	});

	it("says that a list which fails the check is not searched", () => {
		renderPage();
		const how = screen.getByRole("region", { name: /how it works/i });
		expect(
			within(how).getByText(/checks that the lists are genuine/i),
		).toBeInTheDocument();
		const why = screen.getByRole("region", { name: /why/i });
		expect(
			within(why).getByText(/you get an error instead of a result/i),
		).toBeInTheDocument();
	});

	it("says that customers are checked again when their page is opened", () => {
		// That page alone runs the re-check. "When you open the app" would leave
		// somebody who only searches waiting for a check that never comes.
		renderPage();
		const records = screen.getByRole("region", { name: /customer records/i });
		expect(records).toHaveTextContent(
			/if a list changes, your customers are checked again the next time you open the customer page/i,
		);
	});

	it("says what the customer page can miss", () => {
		// Two things a green row does not tell: that page misses names the search
		// finds, and on a small device it checks one list until told otherwise.
		renderPage();
		const records = screen.getByRole("region", { name: /customer records/i });
		expect(records).toHaveTextContent(
			/can miss names the search finds, so search for each name too/i,
		);
		expect(records).toHaveTextContent(
			/on a phone.*checked against the US list only, until you turn on the others in settings/i,
		);
	});

	it("says which columns a spreadsheet needs", () => {
		renderPage();
		const records = screen.getByRole("region", { name: /customer records/i });
		expect(records).toHaveTextContent(
			/spreadsheet with Reference and Name columns/i,
		);
	});

	it("says customer records live in this browser only, and links to /customers", () => {
		renderPage();
		const records = screen.getByRole("region", { name: /customer records/i });
		expect(
			within(records).getByText(
				/saved in this browser only, so clearing your browser data deletes it/i,
			),
		).toBeInTheDocument();
		const cta = within(records).getByRole("link", {
			name: /add your first customer/i,
		});
		expect(cta).toHaveAttribute("href", "/customers");
	});

	it("credits the sources of the lists without calling the product a demo", () => {
		renderPage();
		const footer = screen.getByRole("contentinfo");
		expect(footer).toHaveTextContent(
			/the lists come from the US Treasury \(OFAC\), the EU, the UN and the UK government/i,
		);
		expect(footer).toHaveTextContent(/not legal or compliance advice/i);
		expect(footer.textContent).not.toMatch(/\bdemo\b/i);
	});
});

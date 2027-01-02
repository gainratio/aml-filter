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

function list(id: string, title: string, entitiesCount: number) {
	return { id, title, entitiesCount } as CatalogListInfo;
}

const LIVE_LISTS = [
	list("OFAC_SDN", "OFAC SDN", 18_000),
	list("EU_CONSOLIDATED", "EU consolidated", 5_000),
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

	it("says what the first visit costs, in two short sentences", () => {
		const { container } = renderPage();
		const note = container.querySelector(".landing__footnote");
		expect(note).toHaveTextContent(/first visit downloads about 80 MB/i);
		expect(note).toHaveTextContent(/after that the page opens in seconds/i);
		// A phone searches one list until asked: nobody may find that out late.
		expect(note).toHaveTextContent(/a phone starts with just the US list/i);
		expect(note?.textContent?.match(/\.(\s|$)/g)).toHaveLength(2);
	});

	it("says who it is for, and that it does not meet a legal obligation", () => {
		renderPage();
		const audience = screen.getByText(/made for small businesses/i);
		expect(audience).toHaveTextContent(/not legal advice/i);
		expect(audience).toHaveTextContent(/not a compliance product/i);
		expect(audience).toHaveTextContent(
			/don't rely on it to meet a legal obligation/i,
		);
	});

	it("says the person in the example is made up", () => {
		// The card names someone as "on the US list". Nobody real may be shown that
		// way; tests/e2e-bundle/bundle-boot.spec.ts holds the card to what the app
		// really answers for this name on the made-up sample list.
		const { container } = renderPage();
		const example = container.querySelector(".landing__dossier");
		expect(example).toHaveTextContent(/made-up person/i);
		expect(example).toHaveTextContent("Fakovich");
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
			within(why).getByText("Your customer list stays yours"),
		).toBeInTheDocument();
		expect(
			within(why).getByText("It looks for other spellings too"),
		).toBeInTheDocument();
		expect(
			within(why).getByText("It won't search a bad list"),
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

	it("renders the footer credit without calling the product a demo", () => {
		renderPage();
		const footer = screen.getByRole("contentinfo");
		expect(
			within(footer).getByText(/searches public sanctions data entirely/i),
		).toBeInTheDocument();
		expect(footer.textContent).not.toMatch(/\bdemo\b/i);
	});
});

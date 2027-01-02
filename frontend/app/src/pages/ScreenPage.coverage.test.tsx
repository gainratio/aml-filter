// "No match" may look like an all-clear only when every list was searched and
// none of them is out of date. A business owner reads a green box as "this
// customer is on no sanctions list", so a search of one list, or of old lists,
// must never produce one. The fake engine below answers the way the real one
// does: from the lists it was loaded with, and it says which ones those were.

import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const IPHONE =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1";
const NOW = new Date("2027-01-01T18:00:00Z");
const TODAY = "2027-01-01T06:10:00Z";
const LONG_AGO = "2026-06-19T00:00:00Z";
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

/** A made-up person who is on the EU list and on no other. */
const EU_ONLY = "Boris Vymyshlyenny";
const NOBODY = "Quillon Obbledorf";
/** Nobody either, but the US list holds a name that is a little like it. */
const LOOSELY_ALIKE = "Quillon Vantressa";
/** Made up too. The US list holds a name that "Balanced" shows and "Strict" hides. */
const ONLY_AT_BALANCED = "Tabitha Marchbanks";

function catalogList(id: string, fetchedAt: string, entitiesCount: number) {
	return {
		id,
		title: id,
		version: fetchedAt.slice(0, 10),
		entitiesCount,
		fetchedAt,
		agedFrom: "fetchedAt",
		sourceUpdatedAt: null,
		stale: false,
		staleReason: null,
	};
}

/** The four real lists, with their real sizes on 1 January 2027. */
function catalogFrom(fetchedAt: string) {
	return [
		catalogList("OFAC_SDN", fetchedAt, 19_635),
		catalogList("UN_CONSOLIDATED", fetchedAt, 1_008),
		catalogList("EU_CONSOLIDATED", fetchedAt, 8_009),
		catalogList("UK_OFSI", fetchedAt, 5_791),
	];
}

const euMatch = {
	entity_id: "EU_CONSOLIDATED:1",
	entity_type: "PERSON",
	primary_name: EU_ONLY,
	name_canonical: EU_ONLY.toLowerCase(),
	aliases: [],
	dob: [],
	countries: [],
	nationalities: [],
	addresses: [],
	identifiers: { passport: [], national_id: [], other: {} },
	risk_category: "SANCTION",
	source_list: "EU_CONSOLIDATED",
	list_version: "2027-01-01",
	score: 0.9,
	reasons: [],
	explanation: "",
};

/** Too weak to count as a match, so the page shows no card for it. */
const weakUsMatch = {
	...euMatch,
	entity_id: "OFAC_SDN:1",
	primary_name: "Madeupistan Imaginary Bank",
	name_canonical: "madeupistan imaginary bank",
	source_list: "OFAC_SDN",
	score: 0.35,
	reasons: [
		{ signal: "name_sequence", value: 0.4, contribution: 0.1, description: "" },
	],
};

/** Alike enough for a card at "Balanced" (0.35), not at "Strict" (0.5). */
const balancedUsMatch = { ...weakUsMatch, score: 0.503 };

const MATCHES: Readonly<Record<string, typeof euMatch | typeof weakUsMatch>> = {
	[EU_ONLY]: euMatch,
	[LOOSELY_ALIKE]: weakUsMatch,
	[ONLY_AT_BALANCED]: balancedUsMatch,
};

/** What the website offers, and how the next load of the lists goes. */
const site = {
	catalog: catalogFrom(TODAY) as ReturnType<typeof catalogFrom> | null,
	reachable: true,
	/** Runs when the page loads the lists again. */
	onReload: () => {},
	/** The engine answers once this settles; a real search takes up to seconds. */
	answers: Promise.resolve(),
};

vi.mock("@amlfilter/browser", async (importActual) => {
	const actual = await importActual<typeof import("@amlfilter/browser")>();
	type Selection = { readonly enabledLists?: ReadonlyArray<string> };
	class EngineRuntime {
		#loaded: Record<string, string> = {};
		#load({ enabledLists }: Selection): Promise<void> {
			const loaded = (site.catalog ?? catalogFrom(TODAY)).filter(
				({ id }) => enabledLists?.includes(id) ?? true,
			);
			this.#loaded = Object.fromEntries(
				loaded.map(({ id, version }) => [id, version]),
			);
			return Promise.resolve();
		}
		bootstrap(_config: unknown, _onStage: unknown, selection: Selection) {
			return this.#load(selection);
		}
		reload(selection: Selection) {
			site.onReload();
			return this.#load(selection);
		}
		catalogLists() {
			return site.catalog === null
				? Promise.reject(new Error("catalog read failed"))
				: Promise.resolve(site.catalog);
		}
		syncStats() {
			return {
				chunksFetched: 0,
				chunksReused: 0,
				bytesFetched: 0,
				reachedServer: site.reachable,
			};
		}
		engine() {
			const lists_searched = this.#loaded;
			return {
				allEntities: () => [],
				screen: async ({ name }: { readonly name: string }) => {
					await site.answers;
					const match = MATCHES[name];
					return {
						request_id: "t",
						lists_searched,
						list_versions_used: {},
						execution_time_ms: 1,
						matches:
							match !== undefined && match.source_list in lists_searched
								? [match]
								: [],
					};
				},
			};
		}
		dispose() {}
	}
	return {
		...actual,
		EngineRuntime,
		configFromEnv: () => ({}),
		engineSupport: () => ({ supported: true, missing: [] }),
	};
});

import { ScreenPage } from "./ScreenPage";

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	vi.setSystemTime(NOW);
	site.catalog = catalogFrom(TODAY);
	site.reachable = true;
	site.onReload = () => {};
	site.answers = Promise.resolve();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function openOnPhone(): Promise<void> {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
	await open();
}

async function open(): Promise<void> {
	render(<ScreenPage />);
	await waitFor(() => expect(screen.getByRole("searchbox")).toBeEnabled());
}

/** Type a name and wait for its answer: the box that holds the result. */
async function resultFor(name: string): Promise<HTMLElement> {
	fireEvent.change(screen.getByRole("searchbox"), { target: { value: name } });
	return waitFor(() => {
		const result = document.querySelector<HTMLElement>(".screen-results");
		expect(result?.textContent).toMatch(/match/i);
		return result as HTMLElement;
	});
}

/** Hold the engine's answers back. The function it returns lets them through. */
function holdAnswers(): () => void {
	let release = () => {};
	site.answers = new Promise((resolve) => {
		release = resolve;
	});
	return release;
}

/** The look and the words of an all-clear. None may appear after a partial check. */
function expectNoAllClear(result: HTMLElement): void {
	expect(document.querySelector(".screen-results--clear")).toBeNull();
	expect(result.textContent).not.toContain("✓");
	expect(result.textContent).not.toMatch(/No sanctions match/i);
}

describe("ScreenPage — a phone that searched only the US list", () => {
	it("says which list was searched, which were not, and never looks clear", async () => {
		await openOnPhone();
		const result = await resultFor(EU_ONLY);
		expectNoAllClear(result);
		expect(result).toHaveTextContent("Not a full check");
		expect(result).toHaveTextContent(
			`No match for “${EU_ONLY}” on the US list.`,
		);
		expect(result).toHaveTextContent(
			"The UN, EU and UK lists were not searched.",
		);
	});

	it("says it in one box when the list held only weaker matches", async () => {
		await openOnPhone();
		const result = await resultFor(LOOSELY_ALIKE);
		expectNoAllClear(result);
		expect(document.querySelector(".screen-results--neutral")).toBeNull();
		const note = document.querySelector(".coverage-note");
		expect(note).toHaveTextContent(
			`No match above the Balanced threshold for “${LOOSELY_ALIKE}” on the US list.`,
		);
		expect(note).toHaveTextContent(
			"The UN, EU and UK lists were not searched.",
		);
	});

	it("offers the other lists right there, with the size of the download", async () => {
		await openOnPhone();
		const result = await resultFor(EU_ONLY);
		fireEvent.click(
			within(result).getByRole("button", {
				name: "Search all 4 lists (about 22 MB the first time)",
			}),
		);
		// The person was on the EU list all along.
		expect(
			await screen.findByText(EU_ONLY, { selector: ".match-card__name" }),
		).toBeVisible();
		expect(screen.queryByText("Not a full check")).not.toBeInTheDocument();
	});

	it("offers it in one place at a time: the page before a search, then the result", async () => {
		await openOnPhone();
		const buttons = () => screen.queryAllByRole("button", { name: /all 4/ });
		expect(buttons()).toHaveLength(1);
		const result = await resultFor(EU_ONLY);
		expect(buttons()).toEqual(within(result).getAllByRole("button"));
	});
});

describe("ScreenPage — every list searched", () => {
	it("shows the all-clear, in words and with the date of the lists", async () => {
		await open();
		const result = await resultFor(NOBODY);
		expect(document.querySelector(".screen-results--clear")).toBeVisible();
		expect(result).toHaveTextContent(
			`✓ No match for “${NOBODY}” on the US, UN, EU and UK lists.`,
		);
		expect(result).toHaveTextContent("Lists updated: 1 January 2027");
	});

	it("stays neutral, with names and dates, when there were weaker matches", async () => {
		await open();
		const result = await resultFor(LOOSELY_ALIKE);
		expectNoAllClear(result);
		expect(result).toHaveTextContent(
			`No match above the Balanced threshold for “${LOOSELY_ALIKE}” on the US, UN, EU and UK lists.`,
		);
		expect(result).toHaveTextContent("Lists updated: 1 January 2027");
	});

	it("never at Strict, which hides weaker matches", async () => {
		await open();
		fireEvent.click(screen.getByRole("radio", { name: "Strict" }));
		const result = await resultFor(NOBODY);
		expectNoAllClear(result);
		expect(result).toHaveTextContent(
			"“Strict” hides weaker matches. Choose “Balanced” to see them.",
		);
	});
});

// A search takes up to seconds on a phone. Until its answer is in, the answer to
// the last question is not an answer: under the new name it reads as a false
// all-clear. Each change below has its answer held back.
describe("ScreenPage — while the answer is on its way", () => {
	const search = () => screen.getByRole("searchbox");
	const CHANGES = {
		name: () => fireEvent.change(search(), { target: { value: EU_ONLY } }),
		strictness: () =>
			fireEvent.click(screen.getByRole("radio", { name: "Balanced" })),
		"date of birth": () =>
			fireEvent.change(screen.getByLabelText(/date of birth/i), {
				target: { value: "1971-03-14" },
			}),
	};

	function expectSearching(): void {
		expect(screen.getByText("Searching…")).toBeVisible();
		expect(document.querySelector(".screen-results")).toBeNull();
	}

	it.each(Object.entries(CHANGES))(
		"another %s takes the last answer off the page at once",
		async (_what, change) => {
			await open();
			fireEvent.click(screen.getByRole("radio", { name: "Strict" }));
			await resultFor(ONLY_AT_BALANCED);
			holdAnswers();
			change();
			expectSearching();
		},
	);

	it("a listed person never stands under the last name's all-clear", async () => {
		await open();
		await resultFor(NOBODY);
		expect(document.querySelector(".screen-results--clear")).toBeVisible();
		const answer = holdAnswers();
		CHANGES.name();
		expectSearching();
		answer();
		expect(
			await screen.findByText(EU_ONLY, { selector: ".match-card__name" }),
		).toBeVisible();
	});

	it("the match that Strict hid shows up at Balanced without an all-clear first", async () => {
		await open();
		fireEvent.click(screen.getByRole("radio", { name: "Strict" }));
		await resultFor(ONLY_AT_BALANCED);
		const answer = holdAnswers();
		CHANGES.strictness();
		expectSearching();
		answer();
		expect(
			await screen.findByText(balancedUsMatch.primary_name, {
				selector: ".match-card__name",
			}),
		).toBeVisible();
	});

	it("other lists need a search of their own", async () => {
		await openOnPhone();
		const result = await resultFor(NOBODY);
		const answer = holdAnswers();
		fireEvent.click(within(result).getByRole("button", { name: /all 4/ }));
		await waitFor(() => expect(search()).toBeEnabled());
		expectSearching();
		answer();
		await waitFor(() =>
			expect(document.querySelector(".screen-results--clear")).toBeVisible(),
		);
	});
});

describe("ScreenPage — lists that are out of date", () => {
	beforeEach(() => {
		site.catalog = catalogFrom(LONG_AGO);
	});

	it("says how old they are, what that means and what to do; never clear", async () => {
		await open();
		const result = await resultFor(NOBODY);
		expectNoAllClear(result);
		expect(result).toHaveTextContent("Not up to date");
		expect(result).toHaveTextContent(
			"The US, UN, EU and UK lists are from 19 June 2026 (196 days old). Anyone added since then is missing.",
		);
		expect(result).toHaveTextContent(
			"Our website had no newer copy when we last looked. Look the name up on the official list too.",
		);
	});

	it("says so when the newer copy cannot be reached", async () => {
		site.reachable = false;
		await open();
		expect(await resultFor(NOBODY)).toHaveTextContent(
			"We could not reach our website to look for a newer copy. You may be offline.",
		);
	});

	it("turns up in an open page too, once its lists get old", async () => {
		site.catalog = catalogFrom(TODAY);
		await open();
		await resultFor(NOBODY);
		expect(document.querySelector(".screen-results--clear")).toBeVisible();
		await act(() => vi.advanceTimersByTimeAsync(THREE_DAYS_MS));
		const result = document.querySelector<HTMLElement>(".screen-results");
		expectNoAllClear(result as HTMLElement);
		expect(result).toHaveTextContent("from 1 January 2027 (3 days old)");
	});

	it("turns into an all-clear once a newer copy is found and searched", async () => {
		await open();
		const result = await resultFor(NOBODY);
		site.onReload = () => {
			site.catalog = catalogFrom(TODAY);
		};
		fireEvent.click(
			within(result).getByRole("button", { name: "Look for a newer copy" }),
		);
		await waitFor(() =>
			expect(document.querySelector(".screen-results--clear")).toBeVisible(),
		);
	});
});

describe("ScreenPage — a device whose clock is behind", () => {
	it("never shows an all-clear, because nobody can tell how old the lists are", async () => {
		vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
		await open();
		const result = await resultFor(NOBODY);
		expectNoAllClear(result);
		expect(result).toHaveTextContent(
			"We can't tell how old the US, UN, EU and UK lists are. The clock on this device seems to be behind: check its date and time.",
		);
	});
});

describe("ScreenPage — when it cannot see which lists there are", () => {
	it("never shows an all-clear", async () => {
		site.catalog = null;
		await open();
		const result = await resultFor(NOBODY);
		expectNoAllClear(result);
		expect(result).toHaveTextContent(
			"We could not see whether there are more lists. Reload the page and check again.",
		);
	});
});

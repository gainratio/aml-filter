// "No match" may look like an all-clear only when every list was searched and
// none of them is out of date. A business owner reads a green box as "this
// customer is on no sanctions list", so a search of one list, or of old lists,
// must never produce one. The fake engine below answers the way the real one
// does: from the lists it was loaded with, and it says which ones those were.

import type { SyncProgress } from "@amlfilter/browser";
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

type OnProgress = (progress: SyncProgress) => void;

/** What the website offers, and how the next load of the lists goes. */
const site = {
	catalog: catalogFrom(TODAY) as ReturnType<typeof catalogFrom> | null,
	/** When false, nothing new loads on this device, the program included. */
	reachable: true,
	/** Runs when the page loads lists that are not on this device yet; the US list
	 * on its own always is. What it throws is what the load fails with. */
	onDownload: async (_onProgress: OnProgress) => {},
	/** The engine answers once this settles; a real search takes up to seconds. */
	answers: Promise.resolve(),
};

const EVERY_LIST = catalogFrom(TODAY).map(({ id }) => id);

/** What this device can do, and what it keeps between visits. */
const device = {
	/** How many lists it can load, and search, before its memory is full. */
	loads: EVERY_LIST.length,
	searches: EVERY_LIST.length,
	/** The lists chosen on it, in the settings that every page reads. */
	chosen: null as ReadonlyArray<string> | null,
};

const OUT_OF_MEMORY = new Error("[wasm] RangeError: Out of memory");

vi.mock("../lib/workstation", () => ({
	readChosenLists: () => Promise.resolve(device.chosen),
	saveChosenLists: (ids: ReadonlyArray<string>) => {
		device.chosen = ids;
		return Promise.resolve();
	},
}));

vi.mock("@amlfilter/browser", async (importActual) => {
	const actual = await importActual<typeof import("@amlfilter/browser")>();
	type Selection = { readonly enabledLists?: ReadonlyArray<string> };
	class EngineRuntime {
		#loaded: Record<string, string> | null = null;
		#load({ enabledLists }: Selection): void {
			const loaded = (site.catalog ?? catalogFrom(TODAY)).filter(
				({ id }) => enabledLists?.includes(id) ?? true,
			);
			if (loaded.length > device.loads) throw OUT_OF_MEMORY;
			this.#loaded = Object.fromEntries(
				loaded.map(({ id, version }) => [id, version]),
			);
		}
		async bootstrap(_config: unknown, _onStage: unknown, selection: Selection) {
			this.#load(selection);
		}
		async fetchPublishedVersion() {
			if (!site.reachable) throw new actual.ListsUnreachableError();
			return "the newest";
		}
		/** Like the real one, it lets go of the old lists before it gets the new. */
		async reload(selection: Selection, onProgress: OnProgress) {
			this.#loaded = null;
			if (!site.reachable) throw new TypeError("Failed to fetch");
			if (selection.enabledLists?.join() !== "OFAC_SDN") {
				await site.onDownload(onProgress);
			}
			this.#load(selection);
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
			if (lists_searched === null) return null;
			return {
				allEntities: () => [],
				screen: async ({ name }: { readonly name: string }) => {
					await site.answers;
					if (Object.keys(lists_searched).length > device.searches) {
						throw OUT_OF_MEMORY;
					}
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
	site.onDownload = async () => {};
	site.answers = Promise.resolve();
	device.loads = EVERY_LIST.length;
	device.searches = EVERY_LIST.length;
	device.chosen = null;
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

/** Hold the download of more lists back; the functions let it get on, or end. */
function holdDownload() {
	let started = (_report: OnProgress) => {};
	const progress = new Promise<OnProgress>((resolve) => {
		started = resolve;
	});
	let finish = () => {};
	const done = new Promise<void>((resolve) => {
		finish = resolve;
	});
	site.onDownload = (onProgress) => {
		started(onProgress);
		return done;
	};
	return {
		finish,
		reach: async (fetched: number, total: number) => {
			const report = await progress;
			act(() => report({ fetched, total, bytes: 0 }));
		},
	};
}

/** Search for somebody on a phone, then ask for the lists that were left out. */
async function askForEveryList(name: string): Promise<void> {
	await openOnPhone();
	await resultFor(name);
	tapSearchAll();
}

function tapSearchAll(): void {
	fireEvent.click(screen.getByRole("button", { name: /all 4/ }));
}

/** The answer that is on the page right now, never one that was taken off it. */
function answerOnPage(): HTMLElement {
	const result = document.querySelector<HTMLElement>(".screen-results");
	if (result === null) throw new Error("there is no answer on the page");
	return result;
}

/** What a phone found out about EU_ONLY before it had the EU list. */
function expectUsAnswer(): void {
	expectNoAllClear(answerOnPage());
	expect(answerOnPage()).toHaveTextContent(
		`No match for “${EU_ONLY}” on the US list.`,
	);
}

const euCard = () =>
	screen.findByText(EU_ONLY, { selector: ".match-card__name" });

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
			`No close match for “${LOOSELY_ALIKE}” on the US list. Some names are a little alike. Choose “Lenient” to see them.`,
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

	it("says beside the all-clear which US lists were not searched", async () => {
		await open();
		const result = await resultFor(NOBODY);
		expect(document.querySelector(".screen-results--clear")).toBeVisible();
		expect(result).toHaveTextContent(/OFAC's smaller lists are not included/);
	});

	it("stays neutral, with names and dates, when there were weaker matches", async () => {
		await open();
		const result = await resultFor(LOOSELY_ALIKE);
		expectNoAllClear(result);
		expect(result).toHaveTextContent(
			`No close match for “${LOOSELY_ALIKE}” on the US, UN, EU and UK lists. Some names are a little alike. Choose “Lenient” to see them.`,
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
});

// On a phone the other lists take up to half a minute. The answer on the page is
// still true meanwhile: it says itself that only the US list was searched.
describe("ScreenPage — while more lists are on their way", () => {
	it("keeps the answer, and counts the download under it", async () => {
		const download = holdDownload();
		await askForEveryList(EU_ONLY);
		expectUsAnswer();
		expect(answerOnPage()).toHaveTextContent(
			"Getting the UN, EU and UK lists…",
		);
		await download.reach(2, 5);
		expect(answerOnPage()).toHaveTextContent(
			"Getting the UN, EU and UK lists… 40%",
		);
		expect(within(answerOnPage()).queryByRole("button")).toBeNull();
	});

	it("keeps it until the lists were searched, and never clears it early", async () => {
		await openOnPhone();
		await resultFor(NOBODY);
		const answer = holdAnswers();
		tapSearchAll();
		await screen.findByText("Searching the US, UN, EU and UK lists…");
		expectNoAllClear(answerOnPage());
		expect(answerOnPage()).toHaveTextContent(
			`No match for “${NOBODY}” on the US list.`,
		);
		answer();
		await waitFor(() =>
			expect(document.querySelector(".screen-results--clear")).toBeVisible(),
		);
	});

	it("a new name does not stand under the old answer meanwhile", async () => {
		const download = holdDownload();
		await askForEveryList(NOBODY);
		fireEvent.change(screen.getByRole("searchbox"), {
			target: { value: EU_ONLY },
		});
		expect(screen.getByText("Searching…")).toBeVisible();
		expect(screen.getByText(/Getting the UN, EU and UK lists…/)).toBeVisible();
		expect(document.querySelector(".screen-results")).toBeNull();
		download.finish();
		expect(await euCard()).toBeVisible();
	});

	it("counts it at the top when nobody was searched for yet", async () => {
		const download = holdDownload();
		await openOnPhone();
		tapSearchAll();
		await download.reach(1, 4);
		expect(document.querySelector(".screen-scope")).toHaveTextContent(
			"Getting the UN, EU and UK lists… 25%",
		);
		download.finish();
		expect(await screen.findByText(/^Searching 4 lists:/)).toBeVisible();
	});
});

describe("ScreenPage — when more lists do not come", () => {
	async function expectOnlyTheUsList(): Promise<void> {
		await screen.findByText(
			"This device can't search the other lists. Use a computer.",
		);
		expectUsAnswer();
		// Nothing to tap: another try would end the same way.
		expect(screen.queryByRole("button", { name: /all 4/ })).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	}

	it("keeps the answer when the memory is full, and says to use a computer", async () => {
		device.loads = 1;
		await askForEveryList(EU_ONLY);
		await expectOnlyTheUsList();
	});

	it("does the same when only the search is too much", async () => {
		device.searches = 1;
		await askForEveryList(EU_ONLY);
		await expectOnlyTheUsList();
		expect(device.chosen).toBeNull();
	});

	it("still searches the US list after that", async () => {
		device.loads = 1;
		await askForEveryList(EU_ONLY);
		await expectOnlyTheUsList();
		await resultFor(ONLY_AT_BALANCED);
		expect(screen.getByText(balancedUsMatch.primary_name)).toBeVisible();
		expect(device.chosen).toBeNull();
	});

	const NOT_REACHED =
		"We could not get the other lists from our website. You may be offline.";

	it("keeps the answer without internet, and still searches the US list", async () => {
		await openOnPhone();
		await resultFor(EU_ONLY);
		site.reachable = false;
		tapSearchAll();
		await screen.findByText(NOT_REACHED);
		expectUsAnswer();
		await resultFor(ONLY_AT_BALANCED);
		expect(screen.getByText(balancedUsMatch.primary_name)).toBeVisible();
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("does the same when the line breaks halfway, and lets the visitor try again", async () => {
		site.onDownload = () => Promise.reject(new TypeError("Failed to fetch"));
		await askForEveryList(EU_ONLY);
		await screen.findByText(NOT_REACHED);
		expectUsAnswer();
		site.onDownload = async () => {};
		tapSearchAll();
		expect(await euCard()).toBeVisible();
		expect(screen.queryByText(NOT_REACHED)).toBeNull();
	});

	it("gives any other reason in the words of the start page", async () => {
		const full = Object.assign(new Error("disk full"), { name: "QuotaError" });
		site.onDownload = () => Promise.reject(full);
		await askForEveryList(EU_ONLY);
		await screen.findByText(
			"Your device is out of space. Clear the cached lists in Settings, then try again.",
		);
		expectUsAnswer();
	});

	it("keeps the answer even when no list can be loaded any more", async () => {
		await openOnPhone();
		await resultFor(EU_ONLY);
		device.loads = 0;
		tapSearchAll();
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Your browser ran out of memory",
		);
		expectUsAnswer();
		device.loads = EVERY_LIST.length;
		fireEvent.click(screen.getByRole("button", { name: "Retry" }));
		await waitFor(() => expect(screen.getByRole("searchbox")).toBeEnabled());
		expect(screen.queryByRole("alert")).toBeNull();
	});
});

// One choice for the whole app: Customers and Settings read the same one.
describe("ScreenPage — the lists chosen on this phone", () => {
	it("keeps them, but only once a search through them has worked", async () => {
		await openOnPhone();
		await resultFor(EU_ONLY);
		const answer = holdAnswers();
		tapSearchAll();
		await screen.findByText("Searching the US, UN, EU and UK lists…");
		expect(device.chosen).toBeNull();
		answer();
		await euCard();
		expect(device.chosen).toEqual(EVERY_LIST);
	});

	it("starts with them the next time", async () => {
		device.chosen = EVERY_LIST;
		await openOnPhone();
		expect(screen.getByText(/^Searching 4 lists:/)).toBeVisible();
		await resultFor(NOBODY);
		expect(document.querySelector(".screen-results--clear")).toBeVisible();
	});

	it("names them, and offers the rest, when they are not all there are", async () => {
		device.chosen = ["EU_CONSOLIDATED"];
		await openOnPhone();
		expect(screen.getByText("Searching 1 list: EU")).toBeVisible();
		expect(
			screen.getByRole("button", {
				name: "Search all 4 lists (about 40 MB the first time)",
			}),
		).toBeVisible();
	});

	it("goes back to the US list when they are too much for it", async () => {
		device.chosen = EVERY_LIST;
		device.loads = 1;
		await openOnPhone();
		expect(
			screen.getByText(
				"Searching US OFAC only on this device, to save memory.",
			),
		).toBeVisible();
		expect(
			screen.getByText(
				"This device can't search the other lists. Use a computer.",
			),
		).toBeVisible();
		await resultFor(EU_ONLY);
		expectUsAnswer();
	});

	it("a computer searches every list, whatever was chosen for the customers", async () => {
		device.chosen = ["EU_CONSOLIDATED"];
		await open();
		expect(screen.getByText(/^Searching 4 lists:/)).toBeVisible();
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
			"The US, UN, EU and UK lists are from 19 June 2026 (196 days old). People put on the lists after that day are not in our copy.",
		);
		expect(result).toHaveTextContent(
			"Our website had no newer copy when we last looked. Look the name up on the official list too: US search page, UN search page, EU search page, UK search page",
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
		site.onDownload = async () => {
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

import {
	calculateAssayScore,
	InstallKeys,
	InstallKeyUnavailable,
	type Match,
	type MatchScoreSubject,
	matchScoreSubject,
	signMatchReceipt,
} from "@amlfilter/browser";
import { memoryInstallKeySql } from "@amlfilter/browser/testing";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstallKeysContext, type KeyService } from "../lib/installKeysContext";
import { DossierCard, dossierFromMatch } from "./DossierCard";

// A valid Ed25519 seed that is NOT this jsdom install's key — receipts signed
// with it must render the distinct untrusted-signer failure, never verified.
const FOREIGN_SEED_HEX = "ab".repeat(32);

function baseMatch(): Match {
	return {
		entity_id: "OFAC_SDN:0001",
		score: 0.914,
		entity_type: "PERSON",
		risk_category: "SANCTION",
		source_list: "OFAC_SDN",
		list_version: "2026-07-15",
		primary_name: "Ivan Fakovich",
		aliases: [],
		countries: [],
		nationalities: [],
		dob: ["1971-03-14"],
		addresses: [],
		identifiers: { passport: [], national_id: [], other: {} },
		reasons: [
			{
				signal: "name_similarity",
				value: 0.914,
				weight: 1,
				contribution: 0.914,
				description: "Name similarity 0.914",
			},
		],
		explanation: "Name similarity 0.914",
	};
}

/** Sign a real receipt for the base match — by default with THIS install's key. */
async function signedMatch(seedHex?: string): Promise<Match> {
	const assay = calculateAssayScore(
		{
			name_vector: 0.8,
			name_sequence: 0.62,
			alias_match: 1,
			dob_match: 0,
			country_match: 0,
		},
		{
			name_vector: 0.6,
			name_sequence: 0.25,
			alias_match: 0.2,
			dob_match: 0.05,
			country_match: 0.05,
		},
	);
	const subject = matchScoreSubject(
		{
			score: assay.score,
			tier: "STRONG",
			possibleThreshold: 0.75,
			assay,
		},
		{
			engineVersion: "engine-test-1",
			watchlistVersion: "watchlist-test-1",
			inputsHash: `sha256:${"0".repeat(64)}`,
		},
	);
	const seed = seedHex ?? (await keys.load()).seedHex;
	return {
		...baseMatch(),
		score_receipt: await signMatchReceipt(subject, seed),
	};
}

// This install's key service, over real in-memory SQLite (jsdom has no OPFS).
let keys: InstallKeys;

function card(match: Match, service: KeyService = keys) {
	return (
		<InstallKeysContext.Provider value={service}>
			<ul>
				<DossierCard dossier={dossierFromMatch(match)} />
			</ul>
		</InstallKeysContext.Provider>
	);
}

function renderCard(match: Match, service: KeyService = keys) {
	return render(card(match, service));
}

function failingService(error: unknown): KeyService {
	return {
		load: () => Promise.reject(error),
		onChange: () => () => undefined,
	};
}

/** The warning on the card itself. */
function headBadge(container: HTMLElement): Element | null {
	return container.querySelector(".match-card__head .receipt-status");
}

/** The verdict inside the closed "Score proof" part. */
function proofBadge(container: HTMLElement): Element | null {
	return container.querySelector(".match-card__receipt .receipt-status");
}

beforeEach(async () => {
	keys = new InstallKeys({
		openSql: (await memoryInstallKeySql()).open,
		legacy: null,
		channel: null,
	});
});
afterEach(cleanup);

describe("dossierFromMatch", () => {
	it("threads the signed score receipt through to the dossier", async () => {
		const match = await signedMatch();
		expect(dossierFromMatch(match).score_receipt).toBe(match.score_receipt);
	});
});

describe("DossierCard receipt verdict", () => {
	it("renders the signed Assay method, input hash, and component evidence", async () => {
		const match = await signedMatch();
		renderCard(match);
		fireEvent.click(await screen.findByText("Score proof"));

		await screen.findByText("Assay amlfilter.additive.v2");
		expect(
			screen.getByText(
				match.score_receipt?.payload.assay?.inputs_hash ?? "missing",
			),
		).toBeVisible();
		expect(screen.getByText("Likeness to the main name")).toBeVisible();
		expect(screen.queryByText("name_vector")).toBeNull();
		expect(screen.getByText("0.8 × 0.6 = 0.48")).toBeVisible();
	});

	it("shows a whole percent on the card and the exact number in the proof", async () => {
		const match = await signedMatch();
		const signed = match.score_receipt?.payload.score ?? Number.NaN;
		const { container } = renderCard({ ...match, score: signed });
		expect(container.querySelector(".match-card__head")).toHaveTextContent(
			/Score 84%/,
		);

		fireEvent.click(await screen.findByText("Score proof"));
		expect(await screen.findByText("0.835 (Strong)")).toBeVisible();
	});

	// A shop owner can't know what "Score unaltered" means, and on the card's first
	// line it pushed "Sanctioned" to second place. A good check is one tap away.
	it("keeps a good check inside Score proof, as an icon and words", async () => {
		const match = await signedMatch();
		const { container } = renderCard(match);

		await waitFor(() => {
			expect(proofBadge(container)?.getAttribute("data-status")).toBe(
				"verified",
			);
		});
		expect(headBadge(container)).toBeNull();
		const badge = proofBadge(container);
		// The verdict must survive without color (WCAG 1.4.1): a distinct icon
		// AND a distinct word label, in a live status region.
		expect(badge?.getAttribute("role")).toBe("status");
		expect(
			badge
				?.querySelector(".receipt-status__icon")
				?.getAttribute("aria-hidden"),
		).toBe("true");
		expect(badge?.querySelector(".receipt-status__text")?.textContent).toBe(
			"Score unaltered",
		);
		expect(
			container.querySelector(".match-card__head .match-card__score")
				?.textContent,
		).toBe("91%");
	});

	it("renders the distinct tampered failure state when the sealed payload is mutated", async () => {
		const match = await signedMatch();
		const receipt = match.score_receipt;
		if (receipt === undefined) throw new Error("test setup: receipt missing");
		const tampered: Match = {
			...match,
			score_receipt: {
				...receipt,
				// Hostile-data simulation: a plain number smuggled where only an
				// AttestedScore may live — exactly what a tamper produces.
				payload: { ...receipt.payload, score: 0.999 } as MatchScoreSubject,
			},
		};
		const { container } = renderCard(tampered);

		await waitFor(() => {
			expect(headBadge(container)?.getAttribute("data-status")).toBe("invalid");
		});
		expect(headBadge(container)?.textContent).toContain(
			"Score altered — don't rely on it",
		);
	});

	it("renders the distinct untrusted-signer failure state for a receipt signed by a foreign key", async () => {
		// Pin this install's key first so the expected key exists and differs.
		await keys.load();
		const foreign = await signedMatch(FOREIGN_SEED_HEX);
		const { container } = renderCard(foreign);

		await waitFor(() => {
			expect(headBadge(container)?.getAttribute("data-status")).toBe(
				"wrong-key",
			);
		});
		expect(headBadge(container)?.textContent).toContain(
			"Score proof from another device",
		);
	});

	it("re-judges a shown receipt the moment the key is reset (fail-closed on rekey)", async () => {
		const match = await signedMatch();
		const { container } = renderCard(match);
		await waitFor(() => {
			expect(proofBadge(container)?.getAttribute("data-status")).toBe(
				"verified",
			);
		});

		// The user resets the signing key (Settings, this tab or another). A
		// receipt already on screen was signed by the OLD key: its badge must
		// drop to the untrusted-signer state, never stay green on a stale key.
		await keys.reset();

		await waitFor(() => {
			expect(headBadge(container)?.getAttribute("data-status")).toBe(
				"wrong-key",
			);
		});
	});

	it("re-judges a NEW receipt against the key the store holds now", async () => {
		const match = await signedMatch();
		const receipt = match.score_receipt;
		if (receipt === undefined) throw new Error("test setup: receipt missing");
		const { container, rerender } = renderCard(match);
		await waitFor(() => {
			expect(proofBadge(container)?.getAttribute("data-status")).toBe(
				"verified",
			);
		});
		const other = new InstallKeys({
			openSql: (await memoryInstallKeySql()).open,
			legacy: null,
			channel: null,
		});

		rerender(card({ ...match, score_receipt: { ...receipt } }, other));

		await waitFor(() => {
			expect(headBadge(container)?.getAttribute("data-status")).toBe(
				"wrong-key",
			);
		});
	});

	it("renders no receipt UI at all for a match without a receipt", () => {
		const { container } = renderCard(baseMatch());
		expect(container.querySelector(".receipt-status")).toBeNull();
		expect(container.querySelector(".match-card__receipt")).toBeNull();
		expect(screen.queryByText("Score proof")).toBeNull();
	});
});

// A receipt-bearing match must NEVER be silent about its check: a gap would read
// as "this match was never sealed". "Score proof" always says where the check
// stands, and a check that could not run or did not pass is on the card itself.
describe("DossierCard trust-anchor states", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("says inside Score proof that the check is still running, without a warning", async () => {
		const match = await signedMatch();
		const { container } = renderCard(match);

		// Synchronously after mount the key cannot have resolved yet: "Score proof"
		// must already say so, not appear later from nothing.
		expect(headBadge(container)).toBeNull();
		const badge = proofBadge(container);
		expect(badge).not.toBeNull();
		expect(badge?.getAttribute("data-status")).toBe("pending");
		expect(badge?.querySelector(".receipt-status__text")?.textContent).toBe(
			"Checking score proof…",
		);

		// And it resolves into the real verdict, not a dead placeholder.
		await waitFor(() => {
			expect(proofBadge(container)?.getAttribute("data-status")).toBe(
				"verified",
			);
		});
	});

	it("warns on the card, and inside Score proof, when the key can't be read", async () => {
		const match = await signedMatch();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		const { container } = renderCard(
			match,
			failingService(new Error("storage fault")),
		);
		await waitFor(() => {
			expect(headBadge(container)?.getAttribute("data-status")).toBe(
				"unavailable",
			);
		});

		// Icon + text in a live status region (WCAG 1.4.1 — same bar as verdicts).
		const badge = headBadge(container);
		expect(badge?.getAttribute("role")).toBe("status");
		expect(
			badge
				?.querySelector(".receipt-status__icon")
				?.getAttribute("aria-hidden"),
		).toBe("true");
		expect(badge?.querySelector(".receipt-status__text")?.textContent).toBe(
			"Score proof can't be checked here",
		);

		expect(proofBadge(container)?.getAttribute("data-status")).toBe(
			"unavailable",
		);
		// No receipt panel may open against a missing trust anchor (fail-closed),
		// and the failure is audit-logged as a structured event.
		expect(container.querySelector(".receipt-panel")).toBeNull();
		expect(warn).toHaveBeenCalledWith(
			"amlfilter.receipt.trust_anchor_load_failed",
			expect.anything(),
		);
	});

	it("warns on the card when another tab holds the key", async () => {
		const match = await signedMatch();
		vi.spyOn(console, "warn").mockImplementation(() => {});

		const { container } = renderCard(
			match,
			failingService(new InstallKeyUnavailable("in use by another tab")),
		);

		await waitFor(() => {
			expect(headBadge(container)?.getAttribute("data-status")).toBe(
				"unavailable",
			);
		});
	});
});

describe("DossierCard receipt panel", () => {
	it("discloses the full signed-receipt panel with envelope and sealed subject", async () => {
		const match = await signedMatch();
		const { container } = renderCard(match);

		// The panel appears once the install key (the trust anchor) has loaded:
		// nothing is judged against a missing key (fail-closed).
		await waitFor(() => {
			expect(container.querySelector(".receipt-panel")).not.toBeNull();
		});
		const disclosure = container.querySelector("details.match-card__receipt");
		expect(disclosure?.querySelector("summary")?.textContent).toBe(
			"Score proof",
		);

		const panel = container.querySelector("section.receipt-panel");
		expect(panel).not.toBeNull();
		await waitFor(() => {
			expect(
				panel?.querySelector(".receipt-status")?.getAttribute("data-status"),
			).toBe("verified");
		});
		// Envelope metadata comes from the receipt-ui panel itself.
		expect(panel?.textContent).toContain("Ed25519");
		// The sealed subject renders through the card's payload renderer.
		expect(panel?.textContent).toContain("Score");
		expect(panel?.textContent).toContain(
			String(match.score_receipt?.payload.score),
		);
		expect(panel?.textContent).toContain("(Strong)");
		expect(panel?.textContent).not.toContain("STRONG");
		expect(screen.getByText("engine-test-1")).toBeTruthy();
		expect(screen.getByText("watchlist-test-1")).toBeTruthy();
	});
});

// Retrieval provenance: which channels brought the entity into the candidate
// set. It is context beside the score evidence — never a score term — so the
// phonetic-only case carries an explicit "the score still decides" note.
describe("DossierCard retrieval provenance", () => {
	function openWhy(): void {
		fireEvent.click(screen.getByText("Why this score?"));
	}

	it("says what the score number means before it breaks the score down", () => {
		renderCard(baseMatch());
		openWhy();
		expect(
			screen.getByText(
				/from 0% to 100%\. the higher it is, the closer the match/i,
			),
		).toBeInTheDocument();
	});

	it("threads retrieved_via from the match into the dossier", () => {
		const match: Match = { ...baseMatch(), retrieved_via: ["token"] };
		expect(dossierFromMatch(match).retrieved_via).toEqual(["token"]);
	});

	it("lists every channel that reached the match, in order", () => {
		renderCard({
			...baseMatch(),
			retrieved_via: ["vector", "token", "phonetic"],
		});
		openWhy();
		expect(
			screen.getByText(
				"Found by: similar name · same word in the name · sounds similar",
			),
		).toBeVisible();
		expect(
			screen.queryByText(/found only because it sounds similar/),
		).toBeNull();
	});

	it("adds a plain note when pronunciation was the ONLY channel", () => {
		renderCard({ ...baseMatch(), retrieved_via: ["phonetic"] });
		openWhy();
		expect(screen.getByText("Found by: sounds similar")).toBeVisible();
		expect(
			screen.getByText(
				"This name was found only because it sounds similar. Sound never adds to the score, so look at the score above.",
			),
		).toBeVisible();
	});

	it("omits the line for a match without provenance (e.g. a stored row)", () => {
		renderCard(baseMatch());
		openWhy();
		expect(screen.queryByText(/^Found by:/)).toBeNull();
		cleanup();
		renderCard({ ...baseMatch(), retrieved_via: [] });
		openWhy();
		expect(screen.queryByText(/^Found by:/)).toBeNull();
	});
});

// Plain words on every result card. The codes stay in the data (the match, the
// signed receipt, exports); a visitor reads words. Each literal is pinned.
describe("DossierCard plain labels", () => {
	function scoredMatch(over: Partial<Match> = {}): Match {
		return {
			...baseMatch(),
			source_list: "UK_OFSI",
			reasons: [
				{
					signal: "name_vector",
					value: 0.753,
					weight: 0.55,
					contribution: 0.414,
					description: "Vector similarity: 0.753",
				},
				{
					signal: "name_sequence",
					value: 0.387,
					weight: 0.25,
					contribution: 0.097,
					description: "Sequence similarity: 0.387",
				},
				{
					signal: "alias_match",
					value: "Vanya Fakovich",
					weight: 0.35,
					contribution: 0.0875,
					description: "Alias match: Vanya Fakovich",
				},
			],
			explanation: "Match due to: alias match",
			...over,
		};
	}

	it("tags the result with the plain name of the list it came from", () => {
		const { container } = renderCard(scoredMatch());
		expect(container.querySelector(".match-card__list")?.textContent).toBe(
			"UK Sanctions List",
		);
		expect(container.textContent).not.toContain("UK_OFSI");
	});

	it("names the risk category in words", () => {
		const { container } = renderCard(scoredMatch());
		expect(container.querySelector(".match-card__badge")?.textContent).toBe(
			"Sanctioned",
		);
	});

	// "Name likeness 50% alike" beside "Spelling close 97% alike" read like a
	// contradiction. They look at different names, so each row says which.
	it("explains the score in plain words, and says which name each number is about", () => {
		const { container } = renderCard(scoredMatch());
		fireEvent.click(screen.getByText("Why this score?"));
		const row = (label: string) =>
			screen.getByText(label).closest(".match-card__signal")?.textContent;
		expect(row("Likeness to the main name")).toContain("75% alike");
		expect(row("Spelling of the closest name")).toContain("39% alike");
		expect(row("Other name that matched")).toContain("Vanya Fakovich");
		expect(
			screen.getByText(
				"Why it matched: it is close to one of the other names on this entry.",
			),
		).toBeVisible();
		const text = container.textContent ?? "";
		for (const jargon of [
			"name_vector",
			"name_sequence",
			"Vector similarity",
			"Sequence similarity",
			"vector",
			"Metaphone",
		]) {
			expect(text).not.toContain(jargon);
		}
	});

	it("leaves out a question nobody asked", () => {
		const { container } = renderCard(
			scoredMatch({
				reasons: [
					...scoredMatch().reasons,
					{
						signal: "entity_type_match",
						value: 0,
						weight: 0,
						contribution: 0,
						description: "No entity type specified in query",
					},
				],
			}),
		);
		fireEvent.click(screen.getByText("Why this score?"));
		expect(container.querySelectorAll(".match-card__signal")).toHaveLength(3);
		expect(container.textContent).not.toMatch(/organisation|query/i);
	});

	it.each([
		[1, "the same"],
		[0.5, "partly the same"],
		[0, "not the same, or not on the list"],
	])("says how the birth date and the country compare (%s)", (value, words) => {
		const reason = { value, weight: 0.05, contribution: 0, description: "x" };
		renderCard(
			scoredMatch({
				reasons: [
					{ ...reason, signal: "dob_match" },
					{ ...reason, signal: "country_match" },
				],
			}),
		);
		fireEvent.click(screen.getByText("Why this score?"));
		expect(screen.getAllByText(words)).toHaveLength(2);
	});

	it("writes out the facts from the list", () => {
		const { container } = renderCard(
			scoredMatch({
				aliases: ["Vanya Fakovich"],
				dob: ["1971-03-14", "1972", "1960-00-00"],
				countries: ["RU"],
			}),
		);
		const facts = [...container.querySelectorAll(".match-card__fact")].map(
			(fact) => [...fact.children].map((part) => part.textContent),
		);
		expect(facts).toEqual([
			["Also known as", "Vanya Fakovich"],
			["Born", "14 March 1971, 1972, 1960-00-00"],
			["Country", "Russia"],
		]);
	});

	it("gives a birthday the same day on every clock", () => {
		vi.stubEnv("TZ", "America/Los_Angeles");
		renderCard(scoredMatch({ dob: ["1971-03-14"] }));
		expect(screen.getByText("14 March 1971")).toBeVisible();
		vi.unstubAllEnvs();
	});

	it("says a no-reason low score is weak instead of printing the engine line", () => {
		renderCard(
			scoredMatch({ explanation: "Low confidence match (score: 0.492)" }),
		);
		expect(screen.getByText("Weak match. Check it by hand.")).toBeVisible();
	});
});

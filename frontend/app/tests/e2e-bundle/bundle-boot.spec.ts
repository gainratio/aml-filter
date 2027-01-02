import { expect, type Locator, type Page, test } from "@playwright/test";
import { onADayWithFreshLists } from "../freshLists";

/**
 * bundle-boot — the headline SIGNED-BUNDLE delta-sync flow, proven END-TO-END in
 * a REAL headless Chromium over the MINIFIED production build with
 * VITE_BUNDLE_BASE_URL=/bundle/origin (set by playwright.bundle.config.ts).
 *
 * It is the permanent regression guard that the recovered edge-proc sync tier is
 * actually wired into EngineRuntime.bootstrap(): the engine must
 *   fetch + verify the signed /latest pointer (cache:no-store) →
 *   content-verify the manifest + every chunk + every reassembled file against
 *   the pinned SAME-ORIGIN public.key (fail-closed) → atomically promote into
 *   OPFS → materialize catalog.json + per-list {entities.jsonl,vectors.f32,
 *   meta.json} → download + compile the ~23 MB MiniLM model → screen in-tab.
 *
 * Asserts: cold boot reaches a screenable state having taken the BUNDLE path
 * (a /bundle/origin/latest + /manifest + /chunk fetch fired, NOT the JSON
 * watchlist/catalog.json); the committed sanctioned name "Ivan Fakovich"
 * surfaces as a scored, explainable match with the published DOB + a dob_match
 * signal; nonsense returns a clean no-match; the console stays clean; a RELOAD
 * re-fetches ZERO chunks (delta reuse from OPFS); and an OFFLINE reload (every
 * /bundle request aborted) still screens from OPFS. localhost is a secure
 * context, so OPFS + WebCrypto work with no COOP/COEP.
 */

const MODEL_LOAD_TIMEOUT_MS = 160_000;
const RESULT_TIMEOUT_MS = 30_000;

/** Wait for the engine to reach "ready": the search box enables only then. */
async function bootToReady(page: Page): Promise<void> {
	const search = page.getByPlaceholder("Search a name, e.g. Ivan Fakovich");
	await expect(search).toBeVisible();
	await expect(search).toBeEnabled({ timeout: MODEL_LOAD_TIMEOUT_MS });
	const alert = page.locator('[role="alert"]');
	if (await alert.count()) {
		throw new Error(`bootstrap errored: ${await alert.first().textContent()}`);
	}
}

/** A scored search card (browse cards carry no score; search cards do). */
function scoredCard(page: Page) {
	return page.locator(".match-card:has(.match-card__score)").first();
}

/** One row under "Why this score?". The score proof lists the same signals as sums. */
function reasonRow(card: Locator, label: RegExp) {
	return card.locator("details:not(.match-card__receipt) .match-card__signal", {
		hasText: label,
	});
}

test("boots over the signed bundle and screens the committed demo entity", async ({
	page,
}) => {
	test.setTimeout(240_000);

	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
	page.on("console", (msg) => {
		if (msg.type() === "error") {
			errors.push(`console.error: ${msg.text()}`);
		}
	});

	// Record every request so we can prove the BUNDLE path (not JSON) was taken.
	const bundleReqs: string[] = [];
	const jsonReqs: string[] = [];
	page.on("request", (req) => {
		const url = req.url();
		if (url.includes("/bundle/origin/")) {
			bundleReqs.push(url);
		}
		if (url.includes("/watchlist/catalog.json")) {
			jsonReqs.push(url);
		}
	});

	await onADayWithFreshLists(page); // the no-match at the end is an all-clear
	// --- cold boot: the banner walks loading-model → downloading → verified ---
	await page.goto("/screen", { waitUntil: "domcontentloaded" });
	// The model is built FIRST (iOS memory order). The demo bundle is tiny, so its
	// "downloading" banner is too brief to assert; the requests below prove the sync.
	await expect(page.locator(".screen-banner")).toContainText(
		/Getting the name checker ready/i,
		{ timeout: RESULT_TIMEOUT_MS },
	);
	await bootToReady(page);

	// The bundle delta-sync fired (signed /latest + manifest + chunk fetches), and
	// the JSON catalog path was NOT taken — proving bootstrap took the bundle path.
	expect(
		bundleReqs.some((u) => u.endsWith("/bundle/origin/latest")),
		`expected a /bundle/origin/latest fetch; saw:\n${bundleReqs.join("\n")}`,
	).toBe(true);
	expect(bundleReqs.some((u) => u.includes("/bundle/origin/manifest/"))).toBe(
		true,
	);
	expect(bundleReqs.some((u) => u.includes("/bundle/origin/chunk/"))).toBe(
		true,
	);
	expect(
		jsonReqs,
		`bundle path must NOT fetch the JSON catalog; saw:\n${jsonReqs.join("\n")}`,
	).toEqual([]);

	// --- browse: the empty box lists the committed demo entity (discoverability) ---
	await expect(
		page.locator(".match-card__name", { hasText: "Ivan Fakovich" }),
	).toBeVisible({ timeout: RESULT_TIMEOUT_MS });

	// --- positive: exact sanctioned name → scored, explainable, full dossier ---
	const search = page.getByPlaceholder("Search a name, e.g. Ivan Fakovich");
	await search.fill("Ivan Fakovich");
	const card = scoredCard(page);
	await expect(card).toBeVisible({ timeout: RESULT_TIMEOUT_MS });
	await expect(card.locator(".match-card__name")).toHaveText("Ivan Fakovich");
	const scoreText =
		(await card.locator(".match-card__score").textContent()) ?? "";
	expect(Number.parseFloat(scoreText)).toBeGreaterThan(0);
	await expect(card.locator(".match-card__why")).not.toBeEmpty();
	expect(await card.locator(".match-card__signal dt").count()).toBeGreaterThan(
		0,
	);

	// --- DOB query yields a date-of-birth signal (the published DOB for this entity) ---
	await page.locator("#screen-dob-input").fill("1971-03-14");
	const dobCard = scoredCard(page);
	await expect(dobCard).toBeVisible({ timeout: RESULT_TIMEOUT_MS });
	await expect(dobCard).toContainText("14 March 1971");
	// The signal is labelled in plain words; the code stays `dob_match`.
	await expect(reasonRow(dobCard, /date of birth/i)).toContainText("the same", {
		timeout: RESULT_TIMEOUT_MS,
	});

	// --- negative: nonsense yields a clean no-match ---
	await page.locator("#screen-dob-input").fill("");
	await search.fill("");
	await search.fill("zxqwqx vbnmlk");
	const clear = page.locator(".screen-results--clear");
	await expect(clear).toBeVisible({ timeout: RESULT_TIMEOUT_MS });
	await expect(clear).toContainText(
		"No match for “zxqwqx vbnmlk” on the US, EU, UN and UK lists.",
	);
	expect(await page.locator(".match-card").count()).toBe(0);

	expect(errors, `in-browser errors:\n${errors.join("\n")}`).toEqual([]);
});

test("the example on the front page is what the app answers for that name", async ({
	page,
}) => {
	test.setTimeout(240_000);

	await page.goto("/", { waitUntil: "domcontentloaded" });
	const example = page.locator(".landing__dossier");
	const typed = await example
		.locator(".landing__dossier-query-val")
		.innerText();
	const found = await example.locator(".landing__dossier-entity").innerText();
	await expect(example).toContainText(/on the US list \(OFAC\)/i);
	await expect(example).toContainText("born 14 March 1971");
	await expect(example).toContainText("also gives the name “Vanya Fakovich”");
	await expect(example).toContainText(/spelled the same or almost the same/i);
	await expect(example).toContainText(/sound alike/i);

	await page.goto("/screen", { waitUntil: "domcontentloaded" });
	await bootToReady(page);
	await page.getByPlaceholder("Search a name, e.g. Ivan Fakovich").fill(typed);
	const card = scoredCard(page);
	await expect(card.locator(".match-card__name")).toHaveText(found, {
		timeout: RESULT_TIMEOUT_MS,
	});
	await expect(card.locator(".match-card__list")).toHaveText("US OFAC");
	await expect(card).toContainText("14 March 1971");
	await expect(card.locator(".match-card__why")).toContainText(
		/spelled the same or almost the same/i,
	);
	await card.getByText("Why this score?").click();
	await expect(reasonRow(card, /other name/i)).toContainText("Vanya Fakovich");
	await expect(card.locator(".match-card__via")).toContainText(
		/sounds similar/i,
	);
	// The engine's own sentence for "nobody asked" never reaches the reader.
	await expect(card).not.toContainText(/query/i);
});

test("reload re-fetches ZERO chunks (delta reuse from OPFS)", async ({
	page,
}) => {
	test.setTimeout(240_000);

	// First boot populates the OPFS chunk store.
	await page.goto("/screen", { waitUntil: "domcontentloaded" });
	await bootToReady(page);

	// Reload: count the /chunk fetches on the SECOND boot. Every chunk is already
	// in OPFS, so the delta sync fetches none. (The signed /latest is still
	// re-fetched no-store — that is the version poll, not a chunk.)
	const chunkReqs: string[] = [];
	page.on("request", (req) => {
		if (req.url().includes("/bundle/origin/chunk/")) {
			chunkReqs.push(req.url());
		}
	});
	await page.reload({ waitUntil: "domcontentloaded" });
	await bootToReady(page);

	expect(
		chunkReqs,
		`expected 0 chunk re-fetches after OPFS warm-up; saw:\n${chunkReqs.join("\n")}`,
	).toEqual([]);
	// Still screenable from the cached, re-verified bundle.
	await expect(
		page.locator(".match-card__name", { hasText: "Ivan Fakovich" }),
	).toBeVisible({ timeout: RESULT_TIMEOUT_MS });
});

test("offline reload still screens from OPFS (fail-closed cache)", async ({
	page,
}) => {
	test.setTimeout(240_000);

	// Warm OPFS online.
	await page.goto("/screen", { waitUntil: "domcontentloaded" });
	await bootToReady(page);

	// Now abort EVERY bundle-origin request: the sync tier must fall back to the
	// cached active version (NetworkError on /latest → readActive) and re-verify
	// the cached bytes fail-closed, then screen entirely from OPFS.
	await page.route("**/bundle/origin/**", (route) => route.abort());
	await page.reload({ waitUntil: "domcontentloaded" });
	await bootToReady(page);

	const search = page.getByPlaceholder("Search a name, e.g. Ivan Fakovich");
	await search.fill("Ivan Fakovich");
	const card = scoredCard(page);
	await expect(card).toBeVisible({ timeout: RESULT_TIMEOUT_MS });
	await expect(card.locator(".match-card__name")).toHaveText("Ivan Fakovich");
});

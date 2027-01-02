import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { onADayWithFreshLists } from "../freshLists";
import { serveListedNames } from "./listedNames";
import { serveSqliteHarness } from "./sqliteHarness";

/**
 * An update reaches people who already have customers. This starts the production
 * build on the database that the app itself wrote, as it was live on 1 January
 * 2027 (commit 641c068): one customer, "Mohammad Ali", with the 20 matches that
 * scored highest, one of them confirmed with a note. The four lists hold more
 * names with both words than one check can show, and the version before this one
 * had never said so.
 *
 * Real engine, real model, real entries, and the lists are the same as in the
 * old check: only the rule for names has changed.
 *
 * Screenshots go to UX_SHOT_DIR when it is set (a validation run), else nowhere.
 */

const HARNESS = "/__live-version";
const DATABASE = join(
	dirname(fileURLToPath(import.meta.url)),
	"fixtures/live-version/mohammad-ali.sqlite3.gz",
);
const CUSTOMER = "KYC-0001";
const CONFIRMED = "Al-houthi Mohamed Ali";
const NOTE = "Same birth date as on the passport.";
const ENGINE_BOOT_TIMEOUT_MS = 160_000;
const SHOT_DIR = process.env.UX_SHOT_DIR;

/** Puts the file where the app keeps its database, with the app's own library. */
const STORE_DATABASE = `
import sqlite3InitModule from "./sqlite/index.mjs";
const file = await fetch("./kyc.sqlite3").then((answer) => answer.arrayBuffer());
const sqlite3 = await sqlite3InitModule();
const pool = await sqlite3.installOpfsSAHPoolVfs({ name: "amlfilter-workstation" });
await pool.importDb("/kyc.sqlite3", new Uint8Array(file));
postMessage("stored");
`;

async function shot(page: Page, name: string): Promise<void> {
	if (SHOT_DIR) {
		await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: true });
	}
}

async function startAsTheLiveVersionLeftIt(page: Page): Promise<void> {
	await serveSqliteHarness(page, {
		base: HARNESS,
		worker: STORE_DATABASE,
		files: { "kyc.sqlite3": gunzipSync(await readFile(DATABASE)) },
	});
	await page.goto(`${HARNESS}/index.html`);
	await page.evaluate(
		(url) =>
			new Promise<void>((resolve, reject) => {
				const worker = new Worker(url, { type: "module" });
				worker.onerror = (event) => reject(new Error(event.message));
				worker.onmessage = () => {
					worker.terminate();
					resolve();
				};
			}),
		`${HARNESS}/worker.mjs`,
	);
}

/** The matches nobody has decided yet, on the Review page. */
function undecided(page: Page): Locator {
	return page.locator("tbody tr", {
		has: page.getByRole("button", { name: "Save decision", exact: true }),
	});
}

async function dismissAll(page: Page): Promise<void> {
	const rows = undecided(page);
	for (let left = await rows.count(); left > 0; left -= 1) {
		const row = rows.first();
		await row.getByRole("combobox").selectOption("FALSE_POSITIVE");
		await row
			.getByRole("button", { name: "Save decision", exact: true })
			.click();
		await expect(rows).toHaveCount(left - 1);
	}
}

test("a customer the live version checked is checked again, keeps the decision, and is never clear while matches are left", async ({
	page,
}) => {
	test.setTimeout(400_000);
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
	});
	let modelRequests = 0;
	page.on("request", (request) => {
		if (request.url().includes("/models/")) modelRequests += 1;
	});
	// A desktop with enough memory checks against all four lists.
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "deviceMemory", { value: 16 });
	});
	await onADayWithFreshLists(page);
	await serveListedNames(page);
	await startAsTheLiveVersionLeftIt(page);

	// Settings first: it starts no check, and says where one starts.
	await page.goto("/settings");
	await expect(
		page.getByText("1 customer is due for a new check."),
	).toBeVisible();
	expect(modelRequests).toBe(0);
	await shot(page, "live-version-1-settings");

	// Review starts it, says so, and then shows what was found.
	await page.goto("/review");
	await expect(page.getByText("Checking 1 customer…")).toBeVisible();
	await shot(page, "live-version-2-review-checking");
	await expect(
		page.getByText(
			/^We now compare names more carefully\. We checked 1 customer again and found \d+ new possible matches\. .*Your decisions are still there\.$/,
		),
	).toBeVisible({ timeout: ENGINE_BOOT_TIMEOUT_MS });
	await expect(page.getByText("Checking 1 customer…")).toHaveCount(0);
	const confirmed = page.locator("tbody tr", { hasText: NOTE });
	await expect(confirmed).toContainText(CONFIRMED);
	await expect(confirmed).toContainText("Confirmed match");
	await expect(undecided(page)).toHaveCount(20);
	await expect(undecided(page).first()).toContainText(
		"Has every word you typed:",
	);
	await expect(page.getByText("Not all matches are shown")).toBeVisible();
	await shot(page, "live-version-3-review-checked");

	const row = page.locator("tbody tr", { hasText: CUSTOMER });
	await page.goto("/customers");
	await expect(row).toContainText("20 to review, then 33 more");

	// Nobody is due any more, so Review starts no engine.
	await page.goto("/review");
	await expect(undecided(page)).toHaveCount(20);
	const before = modelRequests;
	await dismissAll(page);
	expect(modelRequests).toBe(before);

	// All that was shown is decided, and the row is still not done.
	await page.goto("/customers");
	await expect(row).toContainText("Confirmed match, 33 more to check", {
		timeout: ENGINE_BOOT_TIMEOUT_MS,
	});
	await shot(page, "live-version-4-customers-decided");
	await page.getByRole("button", { name: "Check 1 customer now" }).click();
	await expect(row).toContainText("20 to review, then 13 more", {
		timeout: ENGINE_BOOT_TIMEOUT_MS,
	});
	await expect(row.locator(".badge-success")).toHaveCount(0);
	await shot(page, "live-version-5-customers-next");

	expect(errors, `in-browser errors:\n${errors.join("\n")}`).toEqual([]);
});

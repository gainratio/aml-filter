import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

/**
 * People type "Nicolas Maduro"; the list says "MADURO MOROS, Nicolas". A name
 * typed that way scores under the floor of every level, so the Customers page
 * once called a listed man clear. This types three such names, as a person would,
 * into the production build, with the real engine and model and a signed bundle of
 * real entries from the frozen OFAC snapshot.
 *
 * Screenshots go to UX_SHOT_DIR when it is set (a validation run), else nowhere.
 */

const BUNDLE_PATH = "/bundle/origin/";
const LISTED_NAMES = join(
	dirname(fileURLToPath(import.meta.url)),
	"fixtures/listed-names/origin",
);
const TYPED = ["Nicolas Maduro", "Petr Aven", "Viktor Vekselberg"];
const ENGINE_BOOT_TIMEOUT_MS = 160_000;
const SHOT_DIR = process.env.UX_SHOT_DIR;

async function shot(page: Page, name: string): Promise<void> {
	if (SHOT_DIR) {
		await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: true });
	}
}

/** Serve the signed bundle of real names in place of the demo one. */
async function serveListedNames(page: Page): Promise<void> {
	await page.route(`**${BUNDLE_PATH}**`, (route) => {
		const file = new URL(route.request().url()).pathname.split(BUNDLE_PATH)[1];
		return route.fulfill({
			path: join(LISTED_NAMES, file ?? ""),
			contentType:
				file === "latest" ? "application/json" : "application/octet-stream",
		});
	});
}

test("a listed person typed without the middle name is never shown as clear", async ({
	page,
}) => {
	test.setTimeout(240_000);
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
	});
	await serveListedNames(page);

	await page.goto("/customers");
	await page.locator("#analyst-name").fill("E2E Analyst");
	await page.getByRole("button", { name: /start reviewing/i }).click();

	// A row shows the customer's reference, not the name.
	const referenceOf = (name: string) => name.replace(" ", "-");
	const rowOf = (name: string) =>
		page.locator("tbody tr", { hasText: referenceOf(name) });
	for (const name of TYPED) {
		await page.locator("#customer-reference").fill(referenceOf(name));
		await page.locator("#customer-name").fill(name);
		await page.getByRole("button", { name: "Onboard" }).click();
		await expect(rowOf(name)).toContainText("1 to review", {
			timeout: ENGINE_BOOT_TIMEOUT_MS,
		});
	}
	await shot(page, "listed-names-balanced");

	// Strict asks for a closer match, but a name on the list is still on the list.
	await page.goto("/settings");
	await page.getByRole("radio", { name: "Strict" }).click();
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page.getByText(/Re-screened 3 customers/)).toBeVisible({
		timeout: ENGINE_BOOT_TIMEOUT_MS,
	});
	await page.goto("/customers");
	for (const name of TYPED) {
		await expect(rowOf(name)).toContainText("1 to review", {
			timeout: ENGINE_BOOT_TIMEOUT_MS,
		});
	}
	await shot(page, "listed-names-strict");

	expect(errors, `in-browser errors:\n${errors.join("\n")}`).toEqual([]);
});

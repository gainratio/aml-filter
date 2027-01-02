import { expect, type Locator, type Page, test } from "@playwright/test";
import { onADayWithFreshLists } from "../freshLists";
import { serveListedNames } from "./listedNames";

/**
 * People type "Nicolas Maduro"; the list says "MADURO MOROS, Nicolas". A name
 * typed that way scores under the floor of every level, so the Customers page
 * once called a listed man clear. This types three such names, as a person would,
 * into the production build, with the real engine and model and a signed bundle of
 * real entries.
 *
 * Screenshots go to UX_SHOT_DIR when it is set (a validation run), else nowhere.
 */

const TYPED = ["Nicolas Maduro", "Petr Aven", "Viktor Vekselberg"];
/** On no list. It shares a first name, and a few letters, with Viktor Vekselberg. */
const INVENTED = "Viktor Inventberg";
const ENGINE_BOOT_TIMEOUT_MS = 160_000;
const SHOT_DIR = process.env.UX_SHOT_DIR;

async function shot(page: Page, name: string): Promise<void> {
	if (SHOT_DIR) {
		await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: true });
	}
}

/** Collects what the page reports as an error, for a check at the end. */
function errorsOf(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
	});
	return errors;
}

async function startReviewing(page: Page): Promise<void> {
	await page.goto("/customers");
	await page.locator("#analyst-name").fill("E2E Analyst");
	await page.getByRole("button", { name: "Continue", exact: true }).click();
}

/** A row shows the customer's reference, not the name. */
const referenceOf = (name: string) => name.replace(" ", "-");

function rowOf(page: Page, name: string): Locator {
	return page.locator("tbody tr", { hasText: referenceOf(name) });
}

async function addCustomer(page: Page, name: string): Promise<void> {
	await page.locator("#customer-reference").fill(referenceOf(name));
	await page.locator("#customer-name").fill(name);
	await page.getByRole("button", { name: "Save customer" }).click();
}

test("a listed person typed without the middle name is never shown as clear", async ({
	page,
}) => {
	test.setTimeout(240_000);
	const errors = errorsOf(page);
	await serveListedNames(page);

	await startReviewing(page);
	for (const name of TYPED) {
		await addCustomer(page, name);
		await expect(rowOf(page, name)).toContainText("1 to review", {
			timeout: ENGINE_BOOT_TIMEOUT_MS,
		});
	}
	await shot(page, "listed-names-balanced");

	// Strict asks for a closer match, but a name on the list is still on the list.
	await page.goto("/settings");
	await page.getByRole("radio", { name: "Strict" }).click();
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page.getByText(/We checked 3 customers again/)).toBeVisible({
		timeout: ENGINE_BOOT_TIMEOUT_MS,
	});
	await page.goto("/customers");
	for (const name of TYPED) {
		await expect(rowOf(page, name)).toContainText("1 to review", {
			timeout: ENGINE_BOOT_TIMEOUT_MS,
		});
	}
	await shot(page, "listed-names-strict");

	expect(errors, `in-browser errors:\n${errors.join("\n")}`).toEqual([]);
});

test("for an invented name, Customers says that Search also shows similar names", async ({
	page,
}) => {
	test.setTimeout(240_000);
	const errors = errorsOf(page);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "deviceMemory", { value: 16 });
	});
	await onADayWithFreshLists(page);
	await serveListedNames(page);

	await startReviewing(page);
	await addCustomer(page, INVENTED);
	await expect(rowOf(page, INVENTED)).toContainText("No matches", {
		timeout: ENGINE_BOOT_TIMEOUT_MS,
	});
	await expect(
		page.getByText(
			"This page alerts only on close names. Search also shows names that are just similar, so search for a name too if you want to be sure.",
		),
	).toBeVisible();
	await shot(page, "invented-name-customers");

	await page.goto("/screen");
	const search = page.getByPlaceholder("Search a name, e.g. Ivan Fakovich");
	await expect(search).toBeEnabled({ timeout: ENGINE_BOOT_TIMEOUT_MS });
	await search.fill(INVENTED);
	await expect(page.getByText(/^1 possible match /)).toBeVisible();
	await expect(page.locator(".match-card")).toContainText("Vekselberg");
	await shot(page, "invented-name-search");

	expect(errors, `in-browser errors:\n${errors.join("\n")}`).toEqual([]);
});

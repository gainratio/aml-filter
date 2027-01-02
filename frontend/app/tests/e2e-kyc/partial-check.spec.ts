import {
	type BrowserContext,
	devices,
	expect,
	type Page,
	test,
} from "@playwright/test";
import { onADayWithFreshLists } from "../freshLists";
import { isRecoveredPoolContention } from "./consoleNoise";

/**
 * A phone starts with the US list only, to save memory. So "no match" on a phone
 * is not "on no sanctions list", and the app must never let it read that way.
 *
 * The person below is made up and is on the EU list of the demo bundle and on no
 * other. Before this was guarded, a phone answered his name with a green "No
 * sanctions match", and his customer row with a green "No matches".
 */
const EU_ONLY = "Boris Vymyshlyenny";
/** Made up as well, and on no list. */
const NOBODY = "Quillon Vantressa Obbledorf";
const REFERENCE = "PHONE-001";
const NOT_SEARCHED = "The EU, UN and UK lists were not searched.";
const SEARCH_ALL = /^Search all 4 lists \(about 9 KB the first time\)$/;
/** The model is compiled in the tab the first time a name is checked. */
const FIRST_CHECK_MS = 160_000;

test.use({ ...devices["Pixel 7"], viewport: { width: 390, height: 844 } });

function collectErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => {
		if (message.type() !== "error") return;
		if (!isRecoveredPoolContention(message.text())) errors.push(message.text());
	});
	return errors;
}

async function searchFor(page: Page, name: string): Promise<void> {
	const box = page.getByRole("searchbox", {
		name: "Search the sanctions list",
	});
	await expect(box).toBeEnabled({ timeout: FIRST_CHECK_MS });
	await box.fill(name);
}

async function startReviewing(page: Page): Promise<void> {
	await page.locator("#analyst-name").fill("Phone Analyst");
	await page.getByRole("button", { name: /start reviewing/i }).click();
}

/** Holds back every piece of a list that is asked for from now on, so there is
 * time to look at the page. Returns what lets them go. */
async function holdDownloads(context: BrowserContext): Promise<() => void> {
	let letGo: () => void = () => {};
	const held = new Promise<void>((resolve) => {
		letGo = resolve;
	});
	await context.route("**/bundle/origin/chunk/**", async (route) => {
		await held;
		await route.continue();
	});
	return letGo;
}

async function onboard(page: Page, name: string): Promise<void> {
	await page.locator("#customer-reference").fill(REFERENCE);
	await page.locator("#customer-name").fill(name);
	await page.getByRole("button", { name: "Onboard" }).click();
}

test("a name that is only on the EU list never looks clear on the search page", async ({
	page,
}) => {
	const errors = collectErrors(page);
	await onADayWithFreshLists(page);
	await page.goto("/screen");
	await searchFor(page, EU_ONLY);

	const result = page.locator(".screen-results");
	await expect(result).toContainText("Not a full check");
	await expect(result).toContainText(
		`No match for “${EU_ONLY}” on the US list.`,
	);
	await expect(result).toContainText(NOT_SEARCHED);
	await expect(result).not.toContainText("✓");
	await expect(page.locator(".screen-results--clear")).toHaveCount(0);

	await result.getByRole("button", { name: SEARCH_ALL }).click();
	await expect(
		result.locator(".match-card__name", { hasText: EU_ONLY }),
	).toBeVisible({ timeout: FIRST_CHECK_MS });
	expect(errors).toEqual([]);
});

test("the last name's all-clear never carries over to the next name", async ({
	page,
}) => {
	await onADayWithFreshLists(page);
	await page.goto("/screen");
	await searchFor(page, NOBODY);
	await page.getByRole("button", { name: SEARCH_ALL }).click();
	await expect(page.locator(".screen-results--clear")).toContainText(NOBODY, {
		timeout: FIRST_CHECK_MS,
	});

	// Notes every all-clear from here on, however short it is on the page.
	const allClears = await page.evaluateHandle(() => {
		const texts: string[] = [];
		new MutationObserver(() => {
			const box = document.querySelector(".screen-results--clear");
			texts.push(box?.textContent ?? "");
		}).observe(document.body, {
			characterData: true,
			childList: true,
			subtree: true,
		});
		return texts;
	});
	await searchFor(page, EU_ONLY);
	await expect(
		page.locator(".match-card__name", { hasText: EU_ONLY }),
	).toBeVisible({ timeout: FIRST_CHECK_MS });
	expect(await allClears.jsonValue()).not.toContainEqual(
		expect.stringContaining(EU_ONLY),
	);
});

test("the US answer stays while the other lists are fetched, and one tap counts for the whole app", async ({
	context,
	page,
}) => {
	const errors = collectErrors(page);
	await onADayWithFreshLists(page);
	await page.goto("/screen");
	await searchFor(page, EU_ONLY);
	const result = page.locator(".screen-results");
	const searchAll = result.getByRole("button", { name: SEARCH_ALL });
	await expect(searchAll).toBeVisible();

	const letGo = await holdDownloads(context);
	await searchAll.click();
	await expect(result).toContainText("Getting the EU, UN and UK lists…");
	await expect(result).toContainText(
		`No match for “${EU_ONLY}” on the US list.`,
	);
	letGo();
	await expect(
		result.locator(".match-card__name", { hasText: EU_ONLY }),
	).toBeVisible({ timeout: FIRST_CHECK_MS });

	// The customers are checked against the same four lists,
	await page.getByRole("link", { name: "Customers", exact: true }).click();
	await startReviewing(page);
	await expect(
		page.getByText(
			"Your customers are checked against the US, EU, UN and UK lists.",
		),
	).toBeVisible({ timeout: FIRST_CHECK_MS });
	// and the next visit starts with them.
	await page.goto("/screen");
	await expect(page.locator(".screen-scope")).toContainText(
		"Searching 4 lists:",
		{ timeout: FIRST_CHECK_MS },
	);
	expect(errors).toEqual([]);
});

test("asking for the other lists without a connection keeps the US answer and says so", async ({
	context,
	page,
}) => {
	await onADayWithFreshLists(page);
	await page.goto("/screen");
	await searchFor(page, EU_ONLY);
	const result = page.locator(".screen-results");
	const searchAll = result.getByRole("button", { name: SEARCH_ALL });
	await expect(searchAll).toBeVisible();

	await context.setOffline(true);
	await searchAll.click();
	await expect(result).toContainText(
		"We could not get the other lists from our website. You may be offline.",
		{ timeout: FIRST_CHECK_MS },
	);
	await expect(result).toContainText(
		`No match for “${EU_ONLY}” on the US list.`,
	);
	await expect(result).toContainText(NOT_SEARCHED);
	await expect(page.locator(".screen-banner--error")).toHaveCount(0);

	// Back online, the same button does it.
	await context.setOffline(false);
	await searchAll.click();
	await expect(
		result.locator(".match-card__name", { hasText: EU_ONLY }),
	).toBeVisible({ timeout: FIRST_CHECK_MS });
});

test("lists that are months old never look clear, even when all were searched", async ({
	page,
}) => {
	await page.goto("/screen");
	await searchFor(page, NOBODY);

	const result = page.locator(".screen-results");
	await result.getByRole("button", { name: SEARCH_ALL }).click();
	await expect(result).toContainText("Not up to date", {
		timeout: FIRST_CHECK_MS,
	});
	await expect(result).toContainText("are from 19 June 2026");
	await expect(result).not.toContainText("✓");
	await expect(page.locator(".screen-results--clear")).toHaveCount(0);
});

test("with every list turned off, settings and a new customer both say so", async ({
	page,
}) => {
	await onADayWithFreshLists(page);
	await page.goto("/customers");
	await startReviewing(page);
	await page.goto("/settings");
	for (const list of [
		"OFAC SDN",
		"EU Consolidated",
		"UN Consolidated",
		"UK OFSI",
	]) {
		const choice = page.getByRole("checkbox", { name: list });
		await expect(choice).toBeEnabled();
		await choice.uncheck();
	}
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page.locator(".alert-warning")).toContainText(
		"nobody was checked",
		{ timeout: FIRST_CHECK_MS },
	);
	await expect(page.locator(".alert-success")).toHaveCount(0);

	await page.goto("/customers");
	await onboard(page, EU_ONLY);
	await expect(
		page.locator(".alert-warning", { hasText: REFERENCE }),
	).toContainText("No list was searched.", { timeout: FIRST_CHECK_MS });
	await expect(page.locator(".alert-success")).toHaveCount(0);
	const row = page.locator("tbody tr", { hasText: REFERENCE });
	await expect(row).toContainText("No list was searched.");
	await expect(row.locator(".badge-success")).toHaveCount(0);
});

test("an import on a phone names the lists that were not searched", async ({
	page,
}) => {
	const errors = collectErrors(page);
	await onADayWithFreshLists(page);
	await page.goto("/customers");
	await startReviewing(page);
	await page.getByLabel("Customer spreadsheet").setInputFiles({
		name: "customers.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(`Reference,Name\n${REFERENCE},${NOBODY}`),
	});
	await page.getByRole("button", { name: "Import 1 customer" }).click();

	const result = page.getByRole("region", { name: "Import finished" });
	await expect(result.getByRole("status")).toHaveText(
		`1 customer is saved and checked. ${NOT_SEARCHED} The results are in the table below.`,
		{ timeout: FIRST_CHECK_MS },
	);
	expect(errors).toEqual([]);
});

test("a customer checked against one list reads that way, and keeps the alerts of lists that are turned off later", async ({
	page,
}) => {
	const errors = collectErrors(page);
	await onADayWithFreshLists(page);
	await page.goto("/customers");
	await startReviewing(page);
	await onboard(page, EU_ONLY);

	// The message and the row say the same: this was the US list only.
	await expect(page.locator(".alert-warning")).toContainText(NOT_SEARCHED, {
		timeout: FIRST_CHECK_MS,
	});
	await expect(page.locator(".alert-success")).toHaveCount(0);
	const row = page.locator("tbody tr", { hasText: REFERENCE });
	await expect(row).toContainText("US list only");
	await expect(row.locator(".badge-success")).toHaveCount(0);

	// The review page is empty, and says why that proves nothing.
	await page.goto("/review");
	await expect(
		page.getByText("No full check for 1 of 1 customers"),
	).toBeVisible();

	// One tap checks the customer against every list and finds him.
	await page.goto("/customers");
	await page.getByRole("button", { name: SEARCH_ALL }).click();
	await expect(row).toContainText("1 to review", { timeout: FIRST_CHECK_MS });

	// With the EU list off again, the alert it raised stays.
	await page.goto("/settings");
	for (const list of ["EU Consolidated", "UN Consolidated", "UK OFSI"]) {
		await page.getByRole("checkbox", { name: list }).uncheck();
	}
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page.locator(".alert-success")).toBeVisible({
		timeout: FIRST_CHECK_MS,
	});
	await page.goto("/customers");
	await expect(row).toContainText("1 to review");
	await expect(row).toContainText(
		"Found on the EU list, which the last check did not search.",
	);
	await expect(row).toContainText("The UN and UK lists were not searched.");
	expect(errors).toEqual([]);
});

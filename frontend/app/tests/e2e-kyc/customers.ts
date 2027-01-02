import { expect, type Locator, type Page } from "@playwright/test";
import { onADayWithFreshLists } from "../freshLists";

/** What a person does on the Customers page, for the tests that start there. */

/** The model is compiled in the tab the first time a name is checked. */
export const CHECK_TIMEOUT_MS = 160_000;

/** Enough memory for all four lists. Up to 4 GB the app starts with the US list
 * alone, as it does on a phone. */
const DESKTOP_GB = 16;
export const PHONE_GB = 4;

/** From the next page load on, the browser says it has this much memory. */
export async function setMemory(page: Page, gigabytes: number): Promise<void> {
	await page.addInitScript((value) => {
		Object.defineProperty(navigator, "deviceMemory", {
			configurable: true,
			value,
		});
	}, gigabytes);
}

/** The Customers page, with all four lists in use. */
export async function openCustomers(page: Page): Promise<void> {
	await setMemory(page, DESKTOP_GB);
	await onADayWithFreshLists(page);
	await page.goto("/customers");
	await page.locator("#analyst-name").fill("Avery Analyst");
	await page.locator("#analyst-name").press("Enter");
}

/** Change pages the way a person does, so that the engine keeps running. */
export async function goTo(
	page: Page,
	name: "Customers" | "Review" | "Settings",
): Promise<void> {
	await page.getByRole("link", { name, exact: true }).click();
}

export async function saveCustomer(
	page: Page,
	reference: string,
	name: string,
): Promise<Locator> {
	await page.locator("#customer-reference").fill(reference);
	await page.locator("#customer-name").fill(name);
	await page.locator("#customer-name").press("Enter");
	return page.getByRole("row").filter({
		has: page.getByRole("button", { name: `Delete ${reference}` }),
	});
}

/** Import one customer for each reference, all with the same name. */
export async function startImport(
	page: Page,
	references: ReadonlyArray<string>,
	name: string,
): Promise<void> {
	const rows = references.map((reference) => `${reference},${name}`);
	await page.getByLabel("Customer spreadsheet").setInputFiles({
		name: "customers.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(["Reference,Name", ...rows].join("\n")),
	});
	await page.getByRole("button", { name: /^Import \d+ customer/ }).click();
}

/** Wait until everybody in the file is saved and checked; returns the result. */
export async function importToFinish(
	page: Page,
	count: number,
): Promise<Locator> {
	const result = page.getByRole("region", { name: "Import finished" });
	const sentence =
		count === 1
			? "1 customer is saved and checked."
			: `${count} customers are saved and checked.`;
	await expect(result.getByRole("status")).toContainText(sentence, {
		timeout: CHECK_TIMEOUT_MS,
	});
	return result;
}

/** Apply what was chosen on the Settings page, and wait until it is done. */
export async function applySettings(page: Page): Promise<void> {
	const done = page.locator(".alert-success");
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(done).toBeVisible({ timeout: CHECK_TIMEOUT_MS });
}

import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	CHECK_TIMEOUT_MS,
	goTo,
	importToFinish,
	openCustomers,
	saveCustomer,
	startImport,
} from "./customers";

/**
 * Checking a whole book of customers takes a while, and people go on working.
 * What they change in the meantime counts: a result that was worked out for the
 * old name or the old strictness is thrown away, and nobody stays green on it.
 *
 * Real page, real Worker and database, real engine over the committed demo lists.
 */

/** A made-up person on the demo US list. */
const LISTED = "Ivan Fakovich";
/** Like the listed name, but too far from it for the "Balanced" strictness. */
const NEARLY_LISTED = "Ivo Fakov";
const REFERENCE = "FIRST-1";
/** Enough that a check of everyone is still running after a few clicks. */
const OTHERS = 150;
/** A check goes newest first, so customers saved later are checked earlier. */
const THE_DAY_AFTER = "2026-06-21T09:00:00Z";

async function saveUnlisted(page: Page, name: string): Promise<Locator> {
	const row = await saveCustomer(page, REFERENCE, name);
	await expect(row).toContainText("No matches", { timeout: CHECK_TIMEOUT_MS });
	return row;
}

/** Import many unlisted people a day later; everyone is checked after it. */
async function importOthers(page: Page): Promise<void> {
	await page.clock.setFixedTime(new Date(THE_DAY_AFTER));
	const references = Array.from({ length: OTHERS }, (_, i) => `LATER-${i}`);
	await startImport(page, references, "Tamsin Wexleyplume");
}

test("a name corrected while the others are being checked keeps its alert", async ({
	page,
}) => {
	await openCustomers(page);
	const row = await saveUnlisted(page, "Anna Beispiel");

	await importOthers(page);
	await page.getByRole("button", { name: `Edit ${REFERENCE}` }).click();
	await page.getByLabel(`Edit name for ${REFERENCE}`).fill(LISTED);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(row).toContainText("1 to review");
	// The check of everyone is still running, and this customer comes last.
	await expect(page.getByRole("button", { name: "Importing…" })).toBeVisible();

	await importToFinish(page, OTHERS);
	await expect(row).toContainText("1 to review");
	await page.reload();
	await expect(row).toContainText("1 to review");
});

test("a looser setting for one list finds more at once", async ({ page }) => {
	await openCustomers(page);
	const row = await saveUnlisted(page, NEARLY_LISTED);

	await goTo(page, "Settings");
	await page.getByLabel("Override for OFAC SDN").selectOption("lenient");
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page.getByText(/^Re-screened 1 customers.* 1 new/)).toBeVisible({
		timeout: CHECK_TIMEOUT_MS,
	});

	await goTo(page, "Customers");
	await expect(row).toContainText("1 to review");
});

test("closing the page halfway through a change of strictness leaves nobody green", async ({
	page,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 2);
	await openCustomers(page);
	const row = await saveUnlisted(page, NEARLY_LISTED);
	await importOthers(page);
	await importToFinish(page, OTHERS);

	await goTo(page, "Settings");
	await page.getByRole("radio", { name: "Lenient" }).click();
	const apply = page.getByRole("button", { name: "Apply" });
	await apply.click();
	// Time to save the setting, but not to check everyone with it.
	await page.waitForTimeout(1_000);
	await expect(apply).toBeDisabled();
	await page.reload();
	await expect(page.getByRole("radio", { name: "Lenient" })).toBeChecked();

	await goTo(page, "Customers");
	await expect(row).toContainText("1 to review", { timeout: CHECK_TIMEOUT_MS });
});

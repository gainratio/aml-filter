import { expect, type Locator, type Page, test } from "@playwright/test";
import {
	applySettings,
	CHECK_TIMEOUT_MS,
	goTo,
	importToFinish,
	openCustomers,
	PHONE_GB,
	saveCustomer,
	setMemory,
	startImport,
} from "./customers";

/**
 * A decision is somebody's work, and the proof of it. Nothing the app does on its
 * own may delete one: not a list that is switched off, not a phone, not another
 * strictness. And every open match is within reach, however many there are.
 *
 * Real page, real Worker and database, real engine over the committed demo lists.
 */

const REFERENCE = "KEEP-1";
/** Made-up people: one on the demo EU list only, one on the demo US list, and a
 * name that only the "Lenient" strictness finds there. */
const ON_EU_LIST = "Boris Vymyshlyenny";
const ON_US_LIST = "Ivan Fakovich";
const NEARLY_ON_US_LIST = "Ivo Fakov";
const NOTE = "Same passport number";
const LIST_LEFT_OUT =
	"Found on the EU list, which the last check did not search.";

function matchOf(page: Page, reference: string): Locator {
	return page.locator("tbody tr", { hasText: reference });
}

/** The saved decision. A strong match has a red badge of its own, and the words
 * are in the list of choices too, so neither of those proves a decision. */
function confirmedBadge(match: Locator): Locator {
	return match.locator(".badge", { hasText: /^Confirmed match$/ });
}

/** Save a customer, wait for the match, and confirm it with a note. */
async function confirmMatch(page: Page, name: string): Promise<Locator> {
	const row = await saveCustomer(page, REFERENCE, name);
	await expect(row).toContainText("1 to review", { timeout: CHECK_TIMEOUT_MS });
	await goTo(page, "Review");
	const match = matchOf(page, REFERENCE);
	await match.getByRole("combobox").selectOption("TRUE_POSITIVE");
	await match.getByLabel(`Notes for ${REFERENCE}`).fill(NOTE);
	await match.locator("button.btn-primary").click();
	await expect(confirmedBadge(match)).toBeVisible();
	return row;
}

async function saveDraftReport(page: Page): Promise<void> {
	await matchOf(page, REFERENCE).locator("button.btn-danger").click();
	await page.locator("#sar-institution").fill("Example Shop Ltd");
	await page.locator("#sar-officer").fill("Avery Analyst");
	await page.locator("#sar-email").fill("avery@example.test");
	await page.getByRole("button", { name: "Save draft" }).click();
	await expect(matchOf(page, REFERENCE)).toContainText("SAR draft (");
}

async function expectConfirmedOnReview(page: Page): Promise<Locator> {
	await goTo(page, "Review");
	const match = matchOf(page, REFERENCE);
	await expect(confirmedBadge(match)).toBeVisible();
	await expect(match).toContainText("Avery Analyst");
	await expect(match).toContainText(NOTE);
	return match;
}

test("a confirmed match stays when its list is switched off, with the note and the report", async ({
	page,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 2);
	await openCustomers(page);
	const row = await confirmMatch(page, ON_EU_LIST);
	await saveDraftReport(page);

	await goTo(page, "Settings");
	await page.getByRole("checkbox", { name: "EU Consolidated" }).uncheck();
	await applySettings(page);

	await goTo(page, "Customers");
	await expect(row).toContainText("Confirmed match");
	await expect(row).toContainText(LIST_LEFT_OUT);
	const match = await expectConfirmedOnReview(page);
	await expect(match).toContainText(LIST_LEFT_OUT);
	await expect(match).toContainText("SAR draft (");

	// With the list switched on again, the check finds him itself.
	await goTo(page, "Settings");
	await page.getByRole("checkbox", { name: "EU Consolidated" }).check();
	await applySettings(page);
	await expect(await expectConfirmedOnReview(page)).not.toContainText(
		"last check",
	);
});

test("a confirmed match stays on a phone, which starts with the US list only", async ({
	page,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 2);
	await openCustomers(page);
	const row = await confirmMatch(page, ON_EU_LIST);

	await setMemory(page, PHONE_GB);
	await page.goto("/customers");

	await expect(row).toContainText(LIST_LEFT_OUT, { timeout: CHECK_TIMEOUT_MS });
	await expect(row).toContainText("Confirmed match");
	await expectConfirmedOnReview(page);
});

test("a confirmed match stays when a stricter setting no longer finds it", async ({
	page,
}) => {
	test.setTimeout(CHECK_TIMEOUT_MS * 2);
	await openCustomers(page);
	await goTo(page, "Settings");
	await page.getByRole("radio", { name: "Lenient" }).click();
	await applySettings(page);
	await goTo(page, "Customers");
	const row = await confirmMatch(page, NEARLY_ON_US_LIST);

	await goTo(page, "Settings");
	await page.getByRole("radio", { name: "Strict" }).click();
	await applySettings(page);

	const gone = "Not in the results of the last check.";
	await expect(await expectConfirmedOnReview(page)).toContainText(gone);
	await goTo(page, "Customers");
	await expect(row).toContainText("Confirmed match");
	await expect(row).toContainText(gone);
});

test("every open match is within reach, however many there are", async ({
	page,
}) => {
	const references = Array.from(
		{ length: 110 },
		(_, i) => `MANY-${String(i + 1).padStart(3, "0")}`,
	);
	await openCustomers(page);
	await startImport(page, references, ON_US_LIST);
	await importToFinish(page, references.length);

	await goTo(page, "Review");
	const needsReview = page.getByRole("tab", { name: /^Needs review/ });
	await needsReview.click();
	await expect(needsReview).toContainText("110");
	const shown = page.locator("tbody tr strong");
	const seen: string[] = [];
	for (const rows of [50, 50, 10]) {
		if (seen.length > 0)
			await page.getByRole("button", { name: "Next" }).click();
		await expect(shown).toHaveCount(rows);
		seen.push(...(await shown.allTextContents()));
	}
	expect(new Set(seen)).toEqual(new Set(references));

	const last = matchOf(page, seen.at(-1) ?? "");
	await last.getByRole("combobox").selectOption("FALSE_POSITIVE");
	await last.locator("button.btn-primary").click();
	await expect(needsReview).toContainText("109");
	await expect(shown).toHaveCount(10);
});

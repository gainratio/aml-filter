import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { isRecoveredPoolContention } from "./consoleNoise";
import { CHECK_TIMEOUT_MS, openCustomers, saveCustomer } from "./customers";

/**
 * Claim: "a report carries the names that a person typed, and no others."
 *
 * Earlier versions put a made-up business and a made-up email address into every
 * report file. Here a person is asked for them once, and the exported file says
 * what they typed, also after the page was closed in between.
 */

const REFERENCE = "CUST-REPORT-001";
const SENDER = {
	institution_name: "Corner Shop Ltd",
	filing_officer: "Avery Analyst",
	contact_email: "avery@corner.example",
};

const institution = (page: Page) => page.locator("#sar-institution");
const officer = (page: Page) => page.locator("#sar-officer");
const email = (page: Page) => page.locator("#sar-email");

/** Load the Review page anew, so that only what is stored is still known. */
async function openReport(page: Page): Promise<void> {
	await page.goto("/review");
	await page
		.locator("tbody tr", { hasText: REFERENCE })
		.first()
		.locator("button.btn-danger")
		.click();
}

test("a report carries the names a person typed, and no others", async ({
	page,
}) => {
	const problems: string[] = [];
	page.on("pageerror", (error) => problems.push(error.message));
	page.on("console", (message) => {
		if (message.type() !== "error") return;
		if (!isRecoveredPoolContention(message.text()))
			problems.push(message.text());
	});
	await openCustomers(page);
	const row = await saveCustomer(page, REFERENCE, "Ivan Fakovich");
	await expect(row).toContainText("1 to review", { timeout: CHECK_TIMEOUT_MS });

	await openReport(page);
	await expect(institution(page)).toHaveValue("");
	await expect(officer(page)).toHaveValue("");
	await expect(email(page)).toHaveValue("");
	await page.getByRole("button", { name: "Save draft" }).click();
	await expect(page.locator(".form-error")).toHaveCount(3);

	await institution(page).fill(SENDER.institution_name);
	await officer(page).fill(SENDER.filing_officer);
	await email(page).fill(SENDER.contact_email);
	await page.getByRole("button", { name: "Save draft" }).click();
	await expect(page.getByRole("dialog")).toBeHidden();

	await openReport(page);
	await expect(institution(page)).toHaveValue(SENDER.institution_name);
	await expect(officer(page)).toHaveValue(SENDER.filing_officer);
	await expect(email(page)).toHaveValue(SENDER.contact_email);
	await page.getByRole("button", { name: "Cancel" }).click();

	await page.getByRole("tab", { name: /^SAR/ }).click();
	const download = page.waitForEvent("download");
	await page.getByRole("button", { name: /^Export .*JSON/ }).click();
	const file = readFileSync(await (await download).path(), "utf8");
	expect(JSON.parse(file).filing_institution).toEqual(SENDER);
	expect(file).not.toContain("GainRatio");
	expect(problems).toEqual([]);
});

import { expect, test } from "@playwright/test";

// Drives the public marketing landing at "/" in a real browser on secure-context
// localhost — the regression guard for the front door every visitor sees. Covers
// the rendered sections, both CTAs navigating, a clean console, and a mobile width.

test.describe("public landing (/)", () => {
	test("renders every section with a clean console", async ({ page }) => {
		const consoleErrors: string[] = [];
		page.on("console", (msg) => {
			if (msg.type() === "error") {
				consoleErrors.push(msg.text());
			}
		});
		page.on("pageerror", (err) => consoleErrors.push(err.message));

		await page.goto("http://localhost:5173/");

		await expect(
			page.getByRole("heading", {
				level: 1,
				name: /check a name against the sanctions lists/i,
			}),
		).toBeVisible();
		await expect(page.getByRole("region", { name: /metrics/i })).toBeVisible();
		await expect(page.getByText("$0")).toBeVisible();
		await expect(page.getByRole("region", { name: /^why$/i })).toBeVisible();
		await expect(
			page.getByRole("region", { name: /how it works/i }),
		).toBeVisible();
		await expect(
			page.getByRole("region", { name: /customer records/i }),
		).toBeVisible();
		await expect(
			page.getByText(/searches public sanctions data entirely/i),
		).toBeVisible();
		// A live product, not a demo: no "demo" wording anywhere on the landing.
		await expect(page.locator("main")).not.toContainText(/\bdemo\b/i);
		// The list tile reads the local signed catalog (committed bundle) and
		// states its real entry total — never the old fixture "demo list" count.
		const metrics = page.getByRole("region", { name: /metrics/i });
		await expect(
			metrics.getByText(/entries on \d+ sanctions lists?/i),
		).toBeVisible({ timeout: 30_000 });

		expect(consoleErrors).toEqual([]);
	});

	test("keeps the customer-records heading readable on the dark panel", async ({
		page,
	}) => {
		await page.goto("http://localhost:5173/");
		const title = page.getByRole("heading", {
			level: 2,
			name: /Keep your customers and your decisions/i,
		});
		await expect(title).toBeVisible();

		const style = await title.evaluate((element) => {
			const computed = window.getComputedStyle(element);
			return {
				color: computed.color,
				fontFamily: computed.fontFamily,
				fontWeight: computed.fontWeight,
			};
		});

		expect(style.color).toBe("rgb(255, 255, 255)");
		expect(style.fontFamily).toContain("Hanken Grotesk");
		expect(Number(style.fontWeight)).toBeGreaterThanOrEqual(700);
	});

	test("primary CTA navigates to in-browser screening", async ({ page }) => {
		await page.goto("http://localhost:5173/");
		await page.getByRole("link", { name: /check a name now/i }).click();
		await expect(page).toHaveURL(/.*\/screen/);
	});

	test("secondary CTA navigates to the customer records", async ({ page }) => {
		await page.goto("http://localhost:5173/");
		await page.getByRole("link", { name: /check your customer list/i }).click();
		await expect(page).toHaveURL(/.*\/customers/);
	});

	test("renders without horizontal overflow at a 375px mobile width", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 375, height: 800 });
		await page.goto("http://localhost:5173/");
		await expect(
			page.getByRole("heading", {
				level: 1,
				name: /check a name against the sanctions lists/i,
			}),
		).toBeVisible();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth + 1,
		);
		expect(overflow).toBe(false);
	});
});

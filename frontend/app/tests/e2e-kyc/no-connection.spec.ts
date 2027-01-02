import { expect, test } from "@playwright/test";
import { goTo } from "./customers";

/**
 * The page that is open works without a connection, but the file that runs the
 * customers' database is only fetched when somebody first opens Customers.
 */
test("without a connection, Customers says so, and opens once it is back", async ({
	context,
	page,
}) => {
	await page.goto("/");
	await context.setOffline(true);
	await goTo(page, "Customers");

	const problem = page.getByRole("alert");
	await expect(problem).toContainText("Check your connection, then retry.");

	await context.setOffline(false);
	await problem.getByRole("button", { name: "Retry" }).click();
	await expect(page.locator("#analyst-name")).toBeVisible();
});

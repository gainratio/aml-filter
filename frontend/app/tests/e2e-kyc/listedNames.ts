import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const BUNDLE_PATH = "/bundle/origin/";
const LISTED_NAMES = join(
	dirname(fileURLToPath(import.meta.url)),
	"fixtures/listed-names/origin",
);

/** Serve the signed bundle of real names in place of the demo one. */
export async function serveListedNames(page: Page): Promise<void> {
	await page.route(`**${BUNDLE_PATH}**`, (route) => {
		const file = new URL(route.request().url()).pathname.split(BUNDLE_PATH)[1];
		return route.fulfill({
			path: join(LISTED_NAMES, file ?? ""),
			contentType:
				file === "latest" ? "application/json" : "application/octet-stream",
		});
	});
}

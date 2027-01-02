import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

/** The very package the workstation's database worker bundles. */
const SQLITE_DIST = join(
	dirname(fileURLToPath(import.meta.url)),
	"../../../packages/amlfilter-workstation/node_modules/@sqlite.org/sqlite-wasm/dist",
);

interface Harness {
	/** Path of the harness on the app's own origin, so it shares its storage. */
	readonly base: string;
	/** Module source of the worker; it finds SQLite at "./sqlite/index.mjs". */
	readonly worker: string;
	/** More files for the worker to fetch, by name. */
	readonly files?: Readonly<Record<string, Buffer>>;
}

/**
 * Serves, on the app's own origin, a blank page at `<base>/index.html` and a
 * worker at `<base>/worker.mjs` that can open the browser's SQLite files.
 */
export async function serveSqliteHarness(
	page: Page,
	{ base, worker, files = {} }: Harness,
): Promise<void> {
	await page.route(`**${base}/**`, async (route) => {
		const name = new URL(route.request().url()).pathname.slice(base.length + 1);
		const file = files[name];
		if (name === "index.html") {
			return route.fulfill({
				contentType: "text/html",
				body: "<!doctype html><title>harness</title>",
			});
		}
		if (name === "worker.mjs") {
			return route.fulfill({ contentType: "text/javascript", body: worker });
		}
		if (name === "sqlite/index.mjs" || name === "sqlite/sqlite3.wasm") {
			return route.fulfill({
				contentType: name.endsWith(".wasm")
					? "application/wasm"
					: "text/javascript",
				body: await readFile(join(SQLITE_DIST, name.slice("sqlite/".length))),
			});
		}
		return file === undefined
			? route.fulfill({ status: 404, body: "not found" })
			: route.fulfill({ contentType: "application/octet-stream", body: file });
	});
}

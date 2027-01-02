// LOCAL build step (NOT run in CI): build the committed demo bundle the app boots
// from, under frontend/app/public/bundle/origin/. What it needs and why its bytes
// are stable: see fixtureBundle.ts.
//
// Run from frontend/:  pnpm --filter @amlfilter/publisher run build-demo-bundle

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildFixtureBundle,
	type FixtureList,
	runFixtureBuild,
} from "./fixtureBundle.ts";
import { parseEntities } from "./sourceEntity.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = resolve(HERE, "../fixtures/demo");
const ORIGIN = resolve(HERE, "../../../app/public/bundle/origin");

const DEMO_VERSION = "demo-1";
const DEMO_SEQUENCE = 1;

const LISTS = [
	{ listId: "OFAC_SDN", title: "OFAC SDN", slug: "ofac" },
	{ listId: "EU_CONSOLIDATED", title: "EU Consolidated", slug: "eu" },
	{ listId: "UN_CONSOLIDATED", title: "UN Consolidated", slug: "un" },
	{ listId: "UK_OFSI", title: "UK OFSI", slug: "uk" },
] as const;

async function readLists(): Promise<FixtureList[]> {
	return Promise.all(
		LISTS.map(async (list) => ({
			...list,
			version: DEMO_VERSION,
			entities: parseEntities(
				await readFile(resolve(DEMO, `${list.slug}.jsonl`), "utf8"),
			),
		})),
	);
}

runFixtureBuild(
	readLists().then((lists) =>
		buildFixtureBundle({
			lists,
			originDir: ORIGIN,
			version: DEMO_VERSION,
			sequence: DEMO_SEQUENCE,
		}),
	),
);

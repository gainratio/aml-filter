// LOCAL build step (NOT run in CI): build the signed bundle the Customers page
// e2e checks real names against, under
// frontend/app/tests/e2e-kyc/fixtures/listed-names/origin/. The entries are copied
// unchanged from the frozen OFAC snapshot in fixtures/recall. What the build needs
// and why its bytes are stable: see fixtureBundle.ts.
//
// Run from frontend/:  pnpm --filter @amlfilter/publisher run build-listed-names-bundle

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildFixtureBundle,
	type FixtureList,
	runFixtureBuild,
} from "./fixtureBundle.ts";
import { decodeFixture } from "./recall/fixture.ts";
import { toWatchlistEntity } from "./sourceEntity.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT = resolve(HERE, "../fixtures/recall/ofac-sdn-corpus.jsonl.gz");
const ORIGIN = resolve(
	HERE,
	"../../../app/tests/e2e-kyc/fixtures/listed-names/origin",
);

const LIST_ID = "OFAC_SDN";
const VERSION = "listed-names-1";

/** People everyone types without the middle or second last name they are listed with. */
const ENTITY_IDS: ReadonlySet<string> = new Set([
	"OFAC_SDN:22790", // MADURO MOROS, Nicolas
	"OFAC_SDN:24306", // VEKSELBERG, Viktor Feliksovich
	"OFAC_SDN:44290", // AVEN, Petr Olegovich
]);

async function readList(): Promise<FixtureList> {
	return {
		listId: LIST_ID,
		title: "OFAC SDN",
		slug: "ofac",
		version: VERSION,
		entities: decodeFixture(await readFile(SNAPSHOT))
			.filter((line) => ENTITY_IDS.has(line.entity_id))
			.map((line, i) =>
				toWatchlistEntity({ ...line, list_version: VERSION }, i + 1),
			),
	};
}

runFixtureBuild(
	readList().then((list) =>
		buildFixtureBundle({
			lists: [list],
			originDir: ORIGIN,
			version: VERSION,
			sequence: 1,
		}),
	),
);

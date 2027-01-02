// LOCAL build step (NOT run in CI): build the signed bundle the Customers page
// e2e checks real names against, under
// frontend/app/tests/e2e-kyc/fixtures/listed-names/origin/. Every entry is one a
// list published: three from the frozen OFAC snapshot in fixtures/recall, the rest
// from the workstation's fixture of the live version. What the build needs and why
// its bytes are stable: see fixtureBundle.ts.
//
// Run from frontend/:  pnpm --filter @amlfilter/publisher run build-listed-names-bundle

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildFixtureBundle,
	FOUR_LISTS,
	runFixtureBuild,
} from "./fixtureBundle.ts";
import { decodeFixture } from "./recall/fixture.ts";
import { toWatchlistEntity } from "./sourceEntity.ts";
import type { WatchlistEntity } from "./types.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT = resolve(HERE, "../fixtures/recall/ofac-sdn-corpus.jsonl.gz");
/** What the four lists published under "Mohammad Ali", more than a check shows. */
const MOHAMMAD_ALI = resolve(
	HERE,
	"../../amlfilter-workstation/src/__fixtures__/live-version/mohammad-ali.json",
);
const ORIGIN = resolve(
	HERE,
	"../../../app/tests/e2e-kyc/fixtures/listed-names/origin",
);

/** The day of that fixture, so a customer the live version checked against these
 * lists is due for a check because of the rule for names alone. */
const VERSION = "2027-01-01";

/** People everyone types without the middle or second last name they are listed with. */
const ENTITY_IDS: ReadonlySet<string> = new Set([
	"OFAC_SDN:22790", // MADURO MOROS, Nicolas
	"OFAC_SDN:24306", // VEKSELBERG, Viktor Feliksovich
	"OFAC_SDN:44290", // AVEN, Petr Olegovich
]);

async function readEntities(): Promise<readonly WatchlistEntity[]> {
	const { listed } = JSON.parse(await readFile(MOHAMMAD_ALI, "utf8")) as {
		readonly listed: readonly WatchlistEntity[];
	};
	return [
		...decodeFixture(await readFile(SNAPSHOT))
			.filter((line) => ENTITY_IDS.has(line.entity_id))
			.map((line, i) =>
				toWatchlistEntity({ ...line, list_version: VERSION }, i + 1),
			),
		...listed.map((entity) => ({ ...entity, list_version: VERSION })),
	];
}

runFixtureBuild(
	readEntities().then((entities) =>
		buildFixtureBundle({
			lists: FOUR_LISTS.map((list) => ({
				...list,
				version: VERSION,
				entities: entities.filter((e) => e.source_list === list.listId),
			})),
			originDir: ORIGIN,
			version: VERSION,
			sequence: 1,
		}),
	),
);

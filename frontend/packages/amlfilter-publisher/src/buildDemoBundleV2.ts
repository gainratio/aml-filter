// LOCAL build step (NOT run in CI): build the committed DEMO-2 signed bundle
// e2e fixture under frontend/app/tests/e2e-bundle/fixtures/bundle-v2/origin/.
//
// This is the SECOND signed bundle the delta-sync e2e routes in (via page.route)
// AFTER the engine has warmed OPFS with the committed v1 bundle. It advances ONLY
// the OFAC list to "demo-2" and changes its entity set (one ADDED sanctioned
// entity, "Testor Newlysanctioned"), while EU/UN/UK are read from the SAME demo
// JSONL at the SAME version ("demo-1"). Because edge-proc content-addresses each
// staged file independently, this makes:
//   - ofac/{entities.jsonl,vectors.f32,meta.json} + the top-level catalog.json
//     change  -> NEW chunks the v2 sync must fetch, and
//   - eu/ un/ uk/ {entities.jsonl,vectors.f32,meta.json} BYTE-IDENTICAL to v1
//     -> their chunks are REUSED from OPFS, fetched ZERO times.
// That is exactly the delta the e2e proves. Rebuild v1 and v2 together: see
// fixtureBundle.ts, which also says what this needs.
//
// Run from frontend/:  pnpm --filter @amlfilter/publisher run build-demo-bundle-v2

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildFixtureBundle,
	type FixtureList,
	FOUR_LISTS,
	runFixtureBuild,
} from "./fixtureBundle.ts";
import { parseEntities } from "./sourceEntity.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
// The unchanged lists are read from fixtures/demo, so the v1 demo fixtures stay
// the single source for them; only the changed OFAC list has its own file.
const DEMO = resolve(HERE, "../fixtures/demo");
const DEMO_V2 = resolve(HERE, "../fixtures/demo-v2");
const ORIGIN = resolve(
	HERE,
	"../../../app/tests/e2e-bundle/fixtures/bundle-v2/origin",
);

const V1_VERSION = "demo-1";
const V2_VERSION = "demo-2";
const V2_SEQUENCE = 2;

const LISTS = FOUR_LISTS.map((list) =>
	list.listId === "OFAC_SDN"
		? { ...list, dir: DEMO_V2, version: V2_VERSION }
		: { ...list, dir: DEMO, version: V1_VERSION },
);

async function readLists(): Promise<FixtureList[]> {
	return Promise.all(
		LISTS.map(async ({ dir, ...list }) => ({
			...list,
			entities: parseEntities(
				await readFile(resolve(dir, `${list.slug}.jsonl`), "utf8"),
			),
		})),
	);
}

runFixtureBuild(
	readLists().then((lists) =>
		buildFixtureBundle({
			lists,
			originDir: ORIGIN,
			version: V2_VERSION,
			sequence: V2_SEQUENCE,
		}),
	),
);

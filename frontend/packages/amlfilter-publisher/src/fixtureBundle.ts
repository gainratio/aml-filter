// The steps every committed, signed fixture bundle goes through: embed the
// canonical names, stage, chunk + sign with the demo key, keep only what is
// served. LOCAL only (not run in CI): it needs `uv` + an edge-proc checkout
// (default: a sibling ../edge-proc; override with EDGEPROC_DIR).
//
// Determinism: generatedAt is FIXED, so the staged bytes, and with them the
// content-addressed hashes and the signed pointer, are stable for one version of
// the model runtime. A newer runtime can change the last bits of a vector, so
// rebuild bundles that must share chunks (v1 and v2) together.

import { rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EMBEDDING_DIM, EMBEDDING_MODEL } from "@amlfilter/browser";
import { removeProducerResidue } from "./buildRealBundle.ts";
import { createNodeEmbedder } from "./nodeEmbedder.ts";
import { publishBundle } from "./publishBundle.ts";
import { type StagedList, stageBundle } from "./stageBundle.ts";
import { packVectors } from "./vectors.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const KEY = resolve(HERE, "../fixtures/demo.key");
const MODELS = resolve(HERE, "../../../app/public/models");
const STAGING = resolve(HERE, "../.bundle-staging");

const GENERATED_AT = "2026-06-19T00:00:00Z";
const BUNDLE_ID = "amlfilter-watchlists";

/** The lists the website offers, as every fixture bundle names them. */
export const FOUR_LISTS = [
	{ listId: "OFAC_SDN", title: "OFAC SDN", slug: "ofac" },
	{ listId: "EU_CONSOLIDATED", title: "EU Consolidated", slug: "eu" },
	{ listId: "UN_CONSOLIDATED", title: "UN Consolidated", slug: "un" },
	{ listId: "UK_OFSI", title: "UK OFSI", slug: "uk" },
] as const;

/** One list of a fixture bundle: its catalog identity and its entities. */
export type FixtureList = Pick<
	StagedList,
	"listId" | "title" | "slug" | "version" | "entities"
>;

export interface FixtureBundle {
	readonly lists: readonly FixtureList[];
	readonly originDir: string;
	readonly version: string;
	readonly sequence: number;
}

async function embedded(list: FixtureList): Promise<StagedList> {
	return {
		...list,
		model: EMBEDDING_MODEL,
		dim: EMBEDDING_DIM,
		vectors: await packVectors(
			createNodeEmbedder(MODELS),
			list.entities.map((entity) => entity.name_canonical),
		),
		// Fixed like generatedAt: a fixture's age is a constant, never a wall clock.
		freshness: {
			fetchedAt: GENERATED_AT,
			sourceUpdatedAt: null,
			stale: false,
			staleReason: null,
		},
	};
}

/** Build one signed bundle and replace whatever `originDir` held. */
export async function buildFixtureBundle({
	lists,
	originDir,
	version,
	sequence,
}: FixtureBundle): Promise<void> {
	const staged: StagedList[] = [];
	for (const list of lists) {
		staged.push(await embedded(list));
	}
	await stageBundle(STAGING, staged, GENERATED_AT);
	await rm(originDir, { recursive: true, force: true });
	await publishBundle({
		srcDir: STAGING,
		originDir,
		keyPath: KEY,
		bundleId: BUNDLE_ID,
		version,
		sequence,
	});
	// edge-proc also writes a producer-side mirror and a lock file next to the
	// served contract. The sync reads only chunk/<hash>, manifest/<hash> and
	// latest, so the committed tree holds exactly those.
	await removeProducerResidue(originDir);
	await rm(STAGING, { recursive: true, force: true });
	process.stdout.write(
		`${lists.length} list(s), v${version} -> ${originDir}\n`,
	);
}

/** Run a build script's work; a failure is printed and ends with exit code 1. */
export function runFixtureBuild(build: Promise<void>): void {
	build.catch((err: unknown) => {
		process.stderr.write(
			`fixture bundle: ${err instanceof Error ? err.message : String(err)}\n`,
		);
		process.exitCode = 1;
	});
}

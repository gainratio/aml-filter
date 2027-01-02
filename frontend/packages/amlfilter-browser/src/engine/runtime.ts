// The browser runtime that turns the signed, verified watchlist bundle into a
// live, in-tab ScreeningEngine — the in-browser replacement for the FastAPI
// screen.
//
//   - the bundle source (bundleSource.ts) delta-syncs + verifies (fail-closed)
//     the signed, content-addressed bundle THROUGH A WORKER, materializes its
//     catalog + each enabled list's files out of the durable browser store, and
//     builds the cosine index + entity map. This is the ONLY catalog/list path:
//     dev, e2e, and prod all run the exact same signed-bundle delta-sync;
//   - the embedder Worker (embedderWorker.ts) owns transformers.js: the ~23 MB
//     all-MiniLM-L6-v2 weights download + ONNX inference for the QUERY only.
//
// bootstrap() drives both through real stages (downloading list… verifying…
// loading model…). Production model loading is intentionally indeterminate while
// transformers.js 4.2.0's progress callback duplicates the ONNX fetch. It is idempotent: the
// engine is built once and cached; later calls return the same instance.

import { ListsUnreachableError } from "./bundleErrors";
import type { OnSyncProgress, SyncProgress } from "./bundleProgress";
import {
	type BundleSource,
	type BundleSourceDeps,
	type BundleSyncStats,
	clearBundleStore,
	openBundleSource,
} from "./bundleSource";
import type { ScreenQuery, ScreenResponse } from "./domain";
import {
	createEmbedder,
	type Embedder,
	type EmbedProgress,
	type OnEmbedProgress,
} from "./embedder";
import { createWorkerEmbedder, spawnEmbedderWorker } from "./embedderClient";
import { withIdleTimeout } from "./idleTimeout";
import {
	createMultiListScreeningEngine,
	createStreamingMultiListScreeningEngine,
	type ListThresholds,
	type MultiListScreeningEngine,
	type StreamingListSource,
} from "./multiEngine";
import { PRESETS } from "./scoring";
import type { ScreenOptions } from "./screeningEngine";
import { compositeVersion } from "./version";
import type {
	LoadedWatchlist,
	ResolvedListFreshness,
	WatchlistCatalog,
	WatchlistCatalogEntry,
} from "./watchlist";
import { WatchlistFormatError } from "./watchlist";

/** Any non-empty string warms the ONNX session; content is discarded. */
const WARMUP_PROMPT = "warm up the model";

/**
 * The model-load bound: the longest the warmup embed (the ~23 MB model download
 * + ONNX compile) may stay SILENT — not the longest it may take.
 *
 * It replaced a 120 s WALL CLOCK, and a wall clock on a download is a bandwidth
 * floor in disguise — 23 MB in 120 s is ~1.6 Mbps, so every
 * visitor slower than that was shown a Retry banner for a download that was
 * working. Measured live on 2026-08-01: a sub-3 Mbps link failed the boot at
 * 356 s with the model as the remaining cause. Exactly the bug already fixed on
 * the sync path, and the wall clock is GONE rather than kept alongside this —
 * two ceilings on one operation is how the next drift starts.
 *
 * WHY 90 s. The window has to exceed the longest legitimate GAP between progress
 * ticks, not the load's duration. Two gaps exist:
 *   - between network chunks. The transport meter emits per stream chunk, so
 *     even a 0.5 Mbps link ticks roughly every 4 s. Never close.
 *   - after the last byte, while ONNX Runtime compiles the graph. NOTHING emits
 *     during that stretch, so it is what sets the floor.
 *
 * The compile gap (last `/models/` response -> engine ready) measured 359-419 ms
 * across four cold boots. But that was localhost, unthrottled, with a warm OS
 * page cache on a developer machine — it is a FLOOR, not a representative value,
 * and a real phone on a cold cache will be far slower. The window is set two
 * orders of magnitude above the measured floor precisely because the honest
 * measurement is weak evidence for the worst case: over-waiting costs a stalled
 * visitor a few extra seconds, while under-waiting breaks the product for
 * everyone on slow hardware. Erring wide is the cheap direction.
 *
 * What it costs a genuinely stalled visitor: 90 s to the error banner — better
 * than the 120 s the wall clock charged them, and now the ONLY people who pay it
 * are people whose download really has stopped.
 */
export const MODEL_LOAD_IDLE_TIMEOUT_MS = 90_000;

/**
 * Last-resort ceiling on the WHOLE boot (download → verify → model load). On
 * expiry the boot rejects, the memo clears, and the UI's error banner + Retry
 * appears. Maps to the future canonical `bundle.timeout` error code; the
 * cold-cache e2e overrides it via `VITE_BOOT_TIMEOUT_MS`.
 *
 * IT IS A BACKSTOP, NOT THE STALL DETECTOR — and it was 180 s until 2026-08-01,
 * which made it the wrong thing entirely. A stalled boot is already caught in
 * seconds by two tighter bounds that key on SILENCE rather than on elapsed time:
 * `FETCH_STALL_TIMEOUT_MS` (30 s with no bytes on a transport fetch) and the engine client's
 * `DEFAULT_REQUEST_TIMEOUT_MS` (30 s with no `sync-progress` tick, re-armed by
 * every chunk). A wedged Worker, a dead origin, a hung fetch — all of those
 * surface long before this ceiling is anywhere near.
 *
 * What is left for this ceiling is only the residual case those two cannot see:
 * a boot that keeps reporting progress and still never finishes. Since it can
 * see nothing but wall-clock time, it CANNOT distinguish that case from a
 * visitor on a slow link — so its only safe setting is one that a healthy slow
 * download can never reach. At 180 s it was below
 * {@link SLOWEST_HEALTHY_COLD_SYNC_MS}: the boot ceiling fired correctly (proven
 * in a real browser) on exactly the people it should have left alone, handing a
 * Fast-3G visitor "Screening list could not be loaded" while their download was
 * two-thirds done and perfectly healthy.
 *
 * 15 minutes clears that worst case by ~68%. The cost is the honest one: a boot
 * that genuinely progresses-but-never-completes now shows its spinner for up to
 * 15 minutes before offering Retry. That path requires an origin feeding real,
 * verified chunks the entire time — every way of getting stuck WITHOUT that is
 * still bounded in ≤30 s.
 */
export const BOOT_TIMEOUT_MS = 900_000;

/**
 * The slowest HEALTHY cold download the boot ceiling must never cut short.
 *
 * The full four-list production bundle is ~46.7 MB fetched as 1,296
 * content-addressed chunks, eight at a time. On Chrome's "Fast 3G" profile that
 * is ~1.6 Mbit/s of throughput plus ~560 ms of round trip on every one of those
 * requests, and a complete, entirely healthy download of it was measured at
 * ~535 s on 2026-08-01. /screen's default OFAC-only selection now fetches ~769
 * of those chunks, so this figure is the WORST case (a visitor who has enabled
 * every list) — which is exactly what a backstop should be sized against. Nothing is wrong on that connection — it is a phone on a bad
 * train. {@link BOOT_TIMEOUT_MS} has to sit above this with room to spare, or
 * the first visitors it ever fires on are the ones it was never meant to catch.
 */
export const SLOWEST_HEALTHY_COLD_SYNC_MS = 535_000;

/** Parse a positive-millisecond override fail-closed: an absent, non-numeric,
 * non-finite, or non-positive value yields `fallback`, so a malformed env var can
 * never weaken a production ceiling to 0/NaN. */
function parsePositiveMs(raw: string | undefined, fallback: number): number {
	if (raw === undefined) {
		return fallback;
	}
	const parsed = Number(raw);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		return fallback;
	}
	return parsed;
}

/**
 * The effective overall-boot timeout: the `VITE_BOOT_TIMEOUT_MS` override if
 * present and valid, otherwise {@link BOOT_TIMEOUT_MS}. The override exists only
 * so the cold-cache e2e can bound the "everything blocked" boot to seconds.
 */
export function bootTimeoutMs(
	env: Readonly<Record<string, string | undefined>>,
): number {
	return parsePositiveMs(env.VITE_BOOT_TIMEOUT_MS, BOOT_TIMEOUT_MS);
}

/**
 * The effective model-load IDLE window: the `VITE_MODEL_LOAD_IDLE_TIMEOUT_MS`
 * override if present and valid, otherwise {@link MODEL_LOAD_IDLE_TIMEOUT_MS}.
 * Fail-closed on a malformed value, like every other ceiling here — the override
 * exists so the cold-cache e2e can bound a blocked model to seconds.
 */
export function modelLoadIdleTimeoutMs(
	env: Readonly<Record<string, string | undefined>>,
): number {
	return parsePositiveMs(
		env.VITE_MODEL_LOAD_IDLE_TIMEOUT_MS,
		MODEL_LOAD_IDLE_TIMEOUT_MS,
	);
}

/**
 * Race a promise against a deadline. Resolves with the promise's value if it
 * settles first; otherwise rejects with `msg`. The timer is always cleared so a
 * resolved promise leaves no pending reject behind.
 */
export function withTimeout<T>(
	p: Promise<T>,
	ms: number,
	msg: string,
): Promise<T> {
	let timer: ReturnType<typeof setTimeout>;
	const deadline = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error(msg)), ms);
	});
	return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Reject a lifecycle operation as soon as its owner is disposed. The wrapped
 * operation is intentionally left running: its own generation checks prevent
 * stale state publication, while the owner can synchronously terminate any
 * Worker it already created. This keeps navigation from waiting on a full boot
 * timeout merely to release a model/WASM heap.
 */
function withAbort<T>(
	p: Promise<T>,
	signal: AbortSignal,
	msg: string,
): Promise<T> {
	if (signal.aborted) {
		return Promise.reject(new Error(msg));
	}
	let onAbort: (() => void) | undefined;
	const aborted = new Promise<never>((_resolve, reject) => {
		onAbort = () => reject(new Error(msg));
		signal.addEventListener("abort", onAbort, { once: true });
	});
	return Promise.race([p, aborted]).finally(() => {
		if (onAbort !== undefined) {
			signal.removeEventListener("abort", onAbort);
		}
	});
}

/** One mebibyte — the step the banner moves in when there is no percentage. */
const BYTES_PER_MIB = 1024 * 1024;

/**
 * The value the boot banner would actually render for this tick: a rounded
 * percent, or whole mebibytes loaded when the server withheld a total. Prefixed
 * so the two scales can never collide in the dedupe below.
 */
function renderedStep(progress: EmbedProgress): string {
	return progress.pct === undefined
		? `b${Math.floor(progress.loaded / BYTES_PER_MIB)}`
		: `p${Math.round(progress.pct)}`;
}

/**
 * Wrap an {@link OnEmbedProgress} so it fires only when the value the banner
 * DISPLAYS changes. The model download streams a tick per network chunk;
 * passing each straight through would re-render the banner hundreds of times.
 * The precise progress is forwarded unchanged (the banner does its own
 * rounding); only the rendered step gates the emit, so a full 0→100 costs at
 * most ~101 stage emissions — or ~1 per megabyte when there is no percentage.
 */
export function throttleModelProgress(emit: OnEmbedProgress): OnEmbedProgress {
	let lastStep: string | undefined;
	return (progress) => {
		const step = renderedStep(progress);
		if (step === lastStep) {
			return;
		}
		lastStep = step;
		emit(progress);
	};
}

/** A bootstrap stage surfaced to the UI. Production currently emits the plain
 * `loading-model` stage; injected embedders may still provide progress. */
export type BootStage =
	| { readonly kind: "downloading"; readonly progress?: SyncProgress }
	| { readonly kind: "verified"; readonly version: string }
	| { readonly kind: "loading-model"; readonly progress?: EmbedProgress }
	| { readonly kind: "ready" };

/** Progress sink; called as bootstrap advances through its stages. */
export type OnStage = (stage: BootStage) => void;

/** The pinned verify key the fail-closed watchlist load is keyed on. */
export interface RuntimeConfig {
	/** Same-origin URL of the pinned ed25519 public key. */
	readonly pubkeyUrl: string;
	/**
	 * The base URL of the signed, content-addressed bundle. Bootstrap delta-syncs
	 * + verifies it (fail-closed) THROUGH A WORKER and screens from the
	 * materialized lists — this is the ONLY catalog/list path, so it is always
	 * present (configFromEnv defaults it to `/bundle/origin`; the env var only
	 * OVERRIDES the default origin). The pinned pubkey is ALWAYS fetched
	 * same-origin from {@link pubkeyUrl}, never from this bundle origin.
	 */
	readonly bundleBaseUrl: string;
}

function sameRuntimeConfig(a: RuntimeConfig, b: RuntimeConfig): boolean {
	return a.pubkeyUrl === b.pubkeyUrl && a.bundleBaseUrl === b.bundleBaseUrl;
}

/**
 * Optional selection + scoring knobs for a bootstrap / re-bootstrap. `enabledLists`,
 * when present, restricts the load to catalog lists whose id is in the set (a stored
 * id absent from the catalog is silently skipped — the catalog is the source of truth
 * for existence; an empty set loads nothing and screens to no matches, which is valid).
 * When absent, EVERY catalog list loads (today's behavior). `thresholds`, when present,
 * feeds the per-list score floors into the engine; when absent the balanced default
 * applies to every list.
 */
export interface RuntimeSelection {
	readonly enabledLists?: ReadonlyArray<string>;
	readonly thresholds?: ListThresholds;
	/** Keep only one list's vector index resident while screening. */
	readonly residency?: "eager" | "streaming";
}

/** Default timeout (150ms) for queued screen() calls during a watchlist hot-swap. */
export const DEFAULT_SWAP_TIMEOUT_MS = 150;

export interface RuntimeScreenOptions extends ScreenOptions {
	readonly swapTimeoutMs?: number;
}

export interface SyncUpdateResult {
	readonly updated: boolean;
	readonly version: string;
}

export class SqlSwapTimeoutError extends Error {
	readonly code = "sql.swap_timeout" as const;
	readonly timeoutMs: number;

	public constructor(timeoutMs: number) {
		super(`Watchlist database swap exceeded ${timeoutMs}ms timeout.`);
		this.name = "SqlSwapTimeoutError";
		this.timeoutMs = timeoutMs;
	}
}

/**
 * A selectable catalog list, surfaced to the settings UI for toggling.
 *
 * Carries the signed catalog entry's RESOLVED freshness. It used to be `{id,
 * title}` alone, and that one projection was why no UI could show how old a list
 * was: the metadata existed in the bundle, survived verification, and was then
 * thrown away one hop before the screen. A user picking lists needs to see that
 * the EU list is three days stale, so the age travels with the list.
 *
 * `agedFrom` says WHICH instant the age was measured from — the list's own
 * `fetchedAt`, or (on a pre-per-list-freshness bundle) the bundle's build stamp.
 * The UI words the age line differently for the two, so it never claims a
 * per-list refresh time it does not have.
 */
export interface CatalogListInfo extends ResolvedListFreshness {
	readonly id: string;
	readonly title: string;
	readonly version: string;
	readonly entitiesCount: number;
}

/** The seams bootstrap depends on; defaulted to the real embedder Worker + the
 * signed-bundle source. `makeEmbedder` receives an optional progress sink for
 * injected implementations; the production worker currently stays indeterminate;
 * `openBundleSource` delta-syncs + verifies (fail-closed) the signed bundle (the
 * ONLY catalog/list path); `clearCache` drops the durable bundle store (the
 * "Clear cached lists" affordance). */
export interface RuntimeDeps {
	readonly makeEmbedder: (onProgress: OnEmbedProgress) => Embedder;
	readonly clearCache: () => Promise<void>;
	/** Open + delta-sync the signed bundle at `baseUrl`, verified fail-closed in the
	 * Worker against the pinned same-origin key at `pubkeyUrl` (the Worker fetches it
	 * — never the bundle origin). The ONLY catalog/list path. Injectable so unit
	 * tests drive the committed bundle over an in-memory store. */
	readonly openBundleSource: (
		baseUrl: string,
		pubkeyUrl: string,
		deps?: BundleSourceDeps,
		onProgress?: OnSyncProgress,
		enabledLists?: ReadonlyArray<string>,
	) => Promise<BundleSource>;
}

const defaultDeps: RuntimeDeps = {
	makeEmbedder: (onProgress) =>
		createWorkerEmbedder(spawnEmbedderWorker(), onProgress),
	// "Clear cached lists": drop the durable bundle store (every chunk +
	// manifest + the active pointer + the IndexedDB rollback floor) THROUGH A
	// TEMPORARY WORKER (sync access handles are Worker-only), under the sync Web
	// Lock. It must NOT sync first: a store whose rollback floor refuses the served
	// pointer is exactly the store the user needs to clear. The next load re-syncs
	// from the now-empty store (re-fetches + re-verifies).
	clearCache: () => clearBundleStore(),
	openBundleSource,
};

/**
 * Best-effort request that the browser keep the list cache + private storage durable
 * (not evicted under storage pressure). FIRE-AND-FORGET: Firefox answers
 * persist() with a permission prompt and leaves the promise pending until the
 * user clicks, so awaiting it hung boot forever. The request is made, never
 * awaited; a rejection (or a synchronous throw) is swallowed. A browser without
 * the Storage API is a no-op — durability is an optimization, never a
 * correctness requirement (every load re-verifies).
 */
function requestPersistentStorage(): void {
	try {
		navigator.storage?.persist?.().catch(() => undefined);
	} catch {
		// Persistence is best-effort; a failure must not abort bootstrap.
	}
}

/** User Timing mark set the moment the embedder warmup has FINISHED, before any
 * signed-list bytes are requested (the iPhone OOM boot order). */
export const MODEL_READY_MARK = "aml:model-ready";

/** Build the production runtime deps (signed-bundle source + embedder Worker). */
export function defaultRuntimeDeps(): RuntimeDeps {
	return defaultDeps;
}

/** The default per-list score floors: the balanced preset threshold for every
 * list. Settings-driven per-list overrides are the next wave; the mechanism
 * exists now (see {@link MultiListScreeningEngine}) but the default has none. */
const DEFAULT_THRESHOLDS: ListThresholds = {
	default: PRESETS.balanced.threshold,
};

// The composite version stamp now lives in ./version, so the score-receipt
// sealer inside MultiListScreeningEngine can stamp it without importing this
// module back (runtime -> multiEngine is already one-directional). Re-exported
// here so every existing `from "./runtime"` call site is unchanged.
export { compositeVersion };

/** The same-origin default bundle base URL: the signed bundle the SPA ships
 * under `public/bundle/origin/`. The signed-bundle delta-sync is the ONLY
 * catalog/list path, so this is always the base url unless overridden. */
const DEFAULT_BUNDLE_BASE_URL = "/bundle/origin";

/** Read Vite env into a RuntimeConfig; the pubkey is pinned same-origin. */
export function configFromEnv(
	env: Readonly<Record<string, string | undefined>>,
): RuntimeConfig {
	// The pinned key ships in the SPA build (public/public.key), served from the
	// app's OWN trusted origin. It is ALWAYS read same-origin — even on the bundle
	// path — never from the bundle origin: it is the trust anchor.
	const pubkeyUrl = new URL("public.key", document.baseURI).toString();
	// The signed-bundle delta-sync is the ONLY catalog/list path, so bundleBaseUrl
	// is ALWAYS a non-empty string: VITE_BUNDLE_BASE_URL only OVERRIDES the default
	// origin (e.g. the bundle e2e lane points it elsewhere). Empty/whitespace/unset
	// → the same-origin default `/bundle/origin`.
	const rawBundle = env.VITE_BUNDLE_BASE_URL?.trim();
	const bundleBaseUrl =
		rawBundle !== undefined && rawBundle.length > 0
			? rawBundle
			: DEFAULT_BUNDLE_BASE_URL;
	return { pubkeyUrl, bundleBaseUrl };
}

/** Re-exported so call sites that only need the pure embedder can build one. */
export { createEmbedder };

/** Project the signed catalog onto the UI's list metadata. */
function catalogListInfo(
	catalog: WatchlistCatalog,
): ReadonlyArray<CatalogListInfo> {
	return catalog.lists.map((entry) => ({
		id: entry.id,
		title: entry.title,
		version: entry.version,
		entitiesCount: entry.entitiesCount,
		fetchedAt: entry.fetchedAt,
		// Which anchor produced that instant travels with it: the UI must not
		// present a bundle build stamp as a per-list refresh time.
		agedFrom: entry.agedFrom,
		sourceUpdatedAt: entry.sourceUpdatedAt,
		stale: entry.stale,
		staleReason: entry.staleReason,
	}));
}

/**
 * Load + verify the signed watchlist, warm the embedder, and build the in-tab
 * ScreeningEngine. Idempotent — the first call wins and its result is cached.
 */
export class EngineRuntime {
	readonly #deps: RuntimeDeps;
	#enginePromise: Promise<MultiListScreeningEngine> | null = null;
	#reloadPromise: Promise<MultiListScreeningEngine> | null = null;
	#ready: MultiListScreeningEngine | null = null;
	#version: string | null = null;
	#syncStats: BundleSyncStats | null = null;
	// Captured on the first successful bootstrap so reload() can re-fetch the
	// watchlist with the same pinned key and reuse the already-warm embedder
	// (no second ~23 MB model download).
	#embedder: Embedder | null = null;
	#config: RuntimeConfig | null = null;
	// The synced bundle (bundle path only): memoized so the catalog + every list +
	// the version poll all read from ONE delta-sync (one signed `/latest` fetch,
	// one verified promote), not N. Keyed implicitly by `#config.bundleBaseUrl`.
	#bundleSource: Promise<BundleSource> | null = null;
	// The active selection + thresholds, carried across reload so a re-bootstrap
	// with no override reuses the last enabled set / score floors.
	#selection: RuntimeSelection = {};
	// Serialize the complete lifecycle boundary. A cache clear must not race a
	// reload/bootstrap and leave an engine pointing at a half-cleared bundle.
	#lifecycleTail: Promise<void> = Promise.resolve();
	// Incremented whenever a boot is superseded by failure, disposal, or cache
	// reset. A timed-out Promise.race cannot cancel its inner build, so the build
	// carries this epoch and refuses to publish stale state when it eventually
	// resumes.
	#generation = 0;
	// Abort signal for the current boot. Disposal aborts this boundary
	// synchronously; the queued cleanup still owns final state reset.
	#bootAbort: AbortController | null = null;
	// The download progress sink of the boot or reload that runs right now. Set for
	// its duration so the (memoized, once-called) openBundleSource threads per-chunk
	// ticks to whoever asked for it; undefined for version polls.
	#onSyncProgress: OnSyncProgress | undefined = undefined;

	public constructor(deps: RuntimeDeps = defaultDeps) {
		this.#deps = deps;
	}

	/** The ready engine, or null before the first successful bootstrap. */
	public engine(): MultiListScreeningEngine | null {
		return this.#ready;
	}

	/** The composite version stamp (sorted `id@version` join), or null before
	 * bootstrap — for the rescan path to compare against a cheap manifest poll. */
	public version(): string | null {
		return this.#version;
	}

	/** Delta-sync statistics from the most recent bundle open, or null before bootstrap. */
	public syncStats(): BundleSyncStats | null {
		return this.#syncStats;
	}

	/**
	 * Screen a query against the active watchlist engine, gating behind an
	 * in-flight reload up to `swapTimeoutMs` (default 150ms). Strictly
	 * LOCAL_ONLY: if a hot-swap exceeds `swapTimeoutMs`, rejects fail-closed with
	 * {@link SqlSwapTimeoutError} rather than sending customer queries to any
	 * remote origin.
	 */
	public async screen(
		query: ScreenQuery,
		options: RuntimeScreenOptions = {},
	): Promise<ScreenResponse> {
		if (this.#reloadPromise !== null) {
			const timeoutMs = options.swapTimeoutMs ?? DEFAULT_SWAP_TIMEOUT_MS;
			const engine = await this.#waitForReload(this.#reloadPromise, timeoutMs);
			return engine.screen(query, options);
		}
		if (this.#ready === null) {
			throw new Error("screen() requires a successful bootstrap first");
		}
		return this.#ready.screen(query, options);
	}

	async #waitForReload(
		reload: Promise<MultiListScreeningEngine>,
		timeoutMs: number,
	): Promise<MultiListScreeningEngine> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => {
				reject(new SqlSwapTimeoutError(timeoutMs));
			}, timeoutMs);
		});
		try {
			return await Promise.race([reload, timeout]);
		} finally {
			if (timer !== undefined) {
				clearTimeout(timer);
			}
		}
	}

	/**
	 * Background delta-sync + conditional hot-swap: polls the signed published
	 * composite version and reloads over the warm embedder only when the
	 * published version differs from the currently loaded version.
	 */
	public async syncUpdate(
		selection?: RuntimeSelection,
	): Promise<SyncUpdateResult> {
		const current = this.version();
		if (current === null) {
			throw new Error("syncUpdate() requires a successful bootstrap first");
		}
		const published = await this.fetchPublishedVersion();
		if (published === current) {
			return { updated: false, version: current };
		}
		await this.reload(selection);
		return { updated: true, version: this.version() ?? published };
	}

	/**
	 * Drop the durable bundle store (every chunk + manifest + the active
	 * pointer) — the "Clear cached lists" affordance. The clear runs THROUGH THE
	 * WORKER (sync access handles are Worker-only) via {@link RuntimeDeps.clearCache}
	 * (whose default opens a bundle source at the same-origin default origin and
	 * calls `.clear()`). The memoized bundle source is then dropped so the next
	 * load re-syncs from the now-empty store (re-fetches + re-verifies). The
	 * An in-flight boot is invalidated before the queue runs; the queue then
	 * disposes any running engine and model worker so the next load starts cleanly.
	 */
	public async clearListCache(): Promise<void> {
		this.#abortBootIfActive();
		return this.#enqueue(async () => {
			this.#generation += 1;
			const source = this.#bundleSource;
			this.#bundleSource = null;
			this.#syncStats = null;
			// Evict the active sync Worker before clearCache opens its temporary
			// worker, keeping the peak worker/WASM footprint bounded on mobile.
			await this.#disposeBundleSource(source);
			// Release vectors and metadata before clearCache opens its temporary sync
			// Worker. The optional embedder disposer terminates the model/WASM worker
			// before that second allocation can start.
			await this.#ready?.disposeWhenIdle();
			this.#ready = null;
			this.#version = null;
			this.#disposeEmbedder();
			this.#embedder = null;
			try {
				await this.#deps.clearCache();
			} finally {
				this.#config = null;
				this.#enginePromise = null;
			}
		});
	}

	/**
	 * Release the running engine (resident vectors + metadata) and the model
	 * worker WITHOUT touching the durable bundle store — the page-unmount
	 * counterpart to {@link clearListCache}. A page that owns its runtime calls
	 * this when it leaves the DOM so its embedder Worker + ONNX WASM heap don't
	 * outlive it; the untouched store keeps the next visit a warm re-sync, not a
	 * full re-download. A dispose invalidates an in-flight boot immediately, then
	 * the lifecycle queue tears down any replacement safely; the instance stays
	 * usable (a later bootstrap re-boots from scratch). Idempotent.
	 */
	public async dispose(): Promise<void> {
		this.#abortBootIfActive();
		return this.#enqueue(async () => {
			this.#generation += 1;
			const source = this.#bundleSource;
			this.#bundleSource = null;
			this.#syncStats = null;
			await this.#disposeBundleSource(source);
			await this.#ready?.disposeWhenIdle();
			this.#ready = null;
			this.#version = null;
			this.#disposeEmbedder();
			this.#embedder = null;
			this.#config = null;
			this.#enginePromise = null;
		});
	}

	/**
	 * Build (or reuse) the engine over the synced bundle, reporting progress. An
	 * optional {@link RuntimeSelection} restricts the loaded lists (`enabledLists`)
	 * and sets the per-list score floors (`thresholds`); both default to "all lists,
	 * balanced floor". Idempotent — the first call wins and its result is cached; a
	 * later enabled-set/threshold change goes through {@link reload}.
	 */
	public bootstrap(
		config: RuntimeConfig,
		onStage: OnStage = () => {},
		selection: RuntimeSelection = {},
	): Promise<MultiListScreeningEngine> {
		if (this.#reloadPromise !== null) {
			return this.#reloadPromise;
		}
		if (this.#enginePromise === null) {
			this.#selection = selection;
			const generation = this.#generation;
			const abort = new AbortController();
			this.#bootAbort = abort;
			// Bound the WHOLE boot, not just the model load: a stalled bundle sync
			// (or a wedged Worker) would otherwise hang the banner on "Downloading…"
			// forever. On expiry the boot rejects → the memo clears → the UI shows
			// its error banner + Retry (maps to future bundle.timeout).
			const deadlineMs = bootTimeoutMs(import.meta.env);
			const build = this.#enqueue(() =>
				withTimeout(
					withAbort(
						this.#build(config, onStage, generation),
						abort.signal,
						"screening engine boot superseded",
					),
					deadlineMs,
					`loading the screening engine timed out after ${deadlineMs}ms`,
				),
			);
			this.#enginePromise = build.then(
				(result) => {
					if (this.#bootAbort === abort) {
						this.#bootAbort = null;
					}
					return result;
				},
				(error: unknown) => {
					// Let a failed (or timed-out) bootstrap be retried by clearing the memo.
					if (this.#bootAbort === abort) {
						this.#bootAbort = null;
						this.#generation += 1;
						this.#disposeEmbedder();
						this.#embedder = null;
						this.#config = null;
						this.#enginePromise = null;
						const source = this.#bundleSource;
						this.#bundleSource = null;
						void this.#disposeBundleSource(source);
					}
					throw error;
				},
			);
		}
		return this.#enginePromise;
	}

	/** EVERY list in the signed catalog as a {@link CatalogListInfo} — the real
	 * selectable set the UI offers (the catalog is the source of truth for which
	 * lists exist), each carrying its own version, entity count and freshness.
	 * A config allows settings to read signed metadata before loading the model. */
	public catalogLists(
		config?: RuntimeConfig,
	): Promise<ReadonlyArray<CatalogListInfo>> {
		return this.#enqueue(async () => {
			let replaced: Promise<BundleSource> | null = null;
			if (
				config !== undefined &&
				this.#config !== null &&
				!sameRuntimeConfig(this.#config, config)
			) {
				if (this.#enginePromise !== null) {
					throw new Error("runtime config cannot change after bootstrap");
				}
				// A catalog-only settings read may have memoized a source for a prior
				// origin; drop it before accepting the new trust/config boundary.
				replaced = this.#bundleSource;
				this.#bundleSource = null;
				this.#config = config;
			}
			if (this.#config === null) {
				if (config === undefined) {
					throw new Error(
						"catalogLists() requires a runtime config before bootstrap",
					);
				}
				this.#config = config;
			}
			try {
				return await this.#catalogLists();
			} finally {
				await this.#disposeBundleSource(replaced);
			}
		});
	}

	async #catalogLists(): Promise<ReadonlyArray<CatalogListInfo>> {
		if (this.#config === null) {
			throw new Error("catalogLists() requires a successful bootstrap first");
		}
		return catalogListInfo(await this.#loadCatalog(this.#config));
	}

	/**
	 * Every catalog list's metadata WITHOUT syncing any list: the sync is scoped to
	 * an empty selection, so only the signed pointer, the manifest and the catalog
	 * chunk move (~123 KB on production, not every list's ~58 MB), all verified
	 * fail-closed like any other read. For pages that only STATE the lists (the
	 * landing page's counts). The source is opened for this call alone and
	 * disposed after, so it can never stand in for a later boot's source.
	 */
	public catalogOnlyLists(
		config: RuntimeConfig,
	): Promise<ReadonlyArray<CatalogListInfo>> {
		return this.#enqueue(async () => {
			const source = this.#deps.openBundleSource(
				config.bundleBaseUrl,
				config.pubkeyUrl,
				undefined,
				undefined,
				[],
			);
			try {
				return catalogListInfo(await (await source).loadCatalog());
			} finally {
				await this.#disposeBundleSource(source);
			}
		});
	}

	/** Just the ids of every catalog list (the selectable set, sans titles). */
	public async catalogListIds(
		config?: RuntimeConfig,
	): Promise<ReadonlyArray<string>> {
		return (await this.catalogLists(config)).map((list) => list.id);
	}

	/**
	 * Re-fetch + re-verify (fail-closed) the catalog and EVERY list, rebuilding the
	 * MultiListScreeningEngine over the SAME already-warm embedder (no second model
	 * download). The old engine and bundle source are released before replacement
	 * loading so mobile refreshes stay single-engine and bounded. A verify failure
	 * rejects and leaves no ready engine; the warm embedder remains available for a
	 * retry. Used by the app's "Check for updates" path once a poll detects a new
	 * publish. Requires a prior successful bootstrap (the embedder + pinned-key
	 * config are captured then); calling reload before that throws. `onSyncProgress`
	 * hears how much of the missing list data has arrived.
	 */
	public reload(
		selection?: RuntimeSelection,
		onSyncProgress?: OnSyncProgress,
	): Promise<MultiListScreeningEngine> {
		if (this.#reloadPromise !== null) {
			return this.#reloadPromise;
		}
		const run = this.#enqueue(() => this.#reload(selection, onSyncProgress));
		this.#reloadPromise = run;
		void run.then(
			() => {
				if (this.#reloadPromise === run) this.#reloadPromise = null;
			},
			() => {
				if (this.#reloadPromise === run) this.#reloadPromise = null;
			},
		);
		return run;
	}

	async #reload(
		selection: RuntimeSelection | undefined,
		onSyncProgress: OnSyncProgress | undefined,
	): Promise<MultiListScreeningEngine> {
		if (this.#embedder === null || this.#config === null) {
			throw new Error("reload() requires a successful bootstrap first");
		}
		// A new selection replaces the active one; omitting it reuses the last
		// enabled set + thresholds (a plain "new publish" reload).
		if (selection !== undefined) {
			this.#selection = selection;
		}
		// Drop the old engine BEFORE loading the replacement. Keeping both eager
		// vector matrices resident during a refresh is the mobile OOM failure mode;
		// a refresh is intentionally single-engine and fail-closed (a failed refresh
		// leaves no ready engine, so the caller can retry from a bounded baseline).
		const previous = this.#ready;
		this.#ready = null;
		this.#version = null;
		this.#enginePromise = null;
		await previous?.disposeWhenIdle();
		// Drop the memoized bundle sync so a reload re-runs the signed delta-sync
		// (picking up a republished `/latest`) after the previous source is released.
		const previousSource = this.#bundleSource;
		this.#bundleSource = null;
		await this.#disposeBundleSource(previousSource);
		this.#onSyncProgress = onSyncProgress;
		try {
			let engine: MultiListScreeningEngine;
			if (this.#selection.residency === "streaming") {
				engine = createStreamingMultiListScreeningEngine(
					await this.#loadStreamingSources(this.#config),
					this.#embedder,
					this.#thresholds(),
				);
			} else {
				const loaded = await this.#loadEnabledLists(this.#config);
				await Promise.all(loaded.map(({ index }) => index.ready()));
				engine = createMultiListScreeningEngine(
					loaded,
					this.#embedder,
					this.#thresholds(),
				);
			}
			this.#ready = engine;
			this.#version = compositeVersion(engine.listVersions());
			this.#enginePromise = Promise.resolve(engine);
			return engine;
		} catch (error) {
			// The old engine/source were intentionally evicted before replacement load,
			// so only dispose a partially-built replacement. The warm embedder remains
			// reusable for a bounded retry; no second model worker is allocated.
			const failedSource = this.#bundleSource;
			this.#bundleSource = null;
			this.#enginePromise = null;
			await this.#disposeBundleSource(failedSource);
			throw error;
		} finally {
			this.#onSyncProgress = undefined;
		}
	}

	/** Queue an operation after the current bootstrap/reload/clear boundary. */
	#enqueue<T>(operation: () => Promise<T>): Promise<T> {
		const run = this.#lifecycleTail.then(operation);
		this.#lifecycleTail = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	/** Release an optional model/WASM worker without making disposal mandatory. */
	#disposeEmbedder(): void {
		this.#embedder?.dispose?.();
	}

	/** Invalidate a boot before queueing its eventual lifecycle cleanup. */
	#abortBootIfActive(): void {
		const abort = this.#bootAbort;
		if (abort === null) {
			return;
		}
		this.#bootAbort = null;
		this.#generation += 1;
		abort.abort();
		this.#disposeEmbedder();
		this.#embedder = null;
		const source = this.#bundleSource;
		this.#bundleSource = null;
		void this.#disposeBundleSource(source);
	}

	/** Evict a memoized source without letting cleanup errors mask the operation. */
	async #disposeBundleSource(
		source: Promise<BundleSource> | null,
	): Promise<void> {
		if (source === null) {
			return;
		}
		try {
			(await source).dispose?.();
		} catch {
			// Source load failures are already surfaced by the owning operation.
		}
	}

	/**
	 * Cheap new-publish poll: fetch + verify (fail-closed) the catalog + EACH
	 * list's tiny manifest (no vectors, no model) and return the SAME composite
	 * stamp shape as {@link version}. The "Check for updates" path compares the
	 * two; a bumped per-list version changes the stamp. It names only the lists
	 * this device uses, so it can never stand for a list nobody searched.
	 * Rejects with {@link ListsUnreachableError} when only the saved copy answered.
	 * Requires a prior bootstrap (the pinned-key config is captured then).
	 */
	public fetchPublishedVersion(): Promise<string> {
		return this.#enqueue(() => this.#fetchPublishedVersion());
	}

	async #fetchPublishedVersion(): Promise<string> {
		if (this.#config === null) {
			throw new Error(
				"fetchPublishedVersion() requires a successful bootstrap first",
			);
		}
		// A FRESH delta-sync (no-store `/latest`) is the version signal — its signed
		// pointer version is the authoritative published stamp, and the catalog's
		// per-entry versions detect a bumped list or an add/remove. Keep the active
		// memoized source alive: streamed engines retain loaders that close over it.
		// Open a short-lived poll source instead, then terminate only that source.
		// Scoped to NOTHING but the catalog: the poll reads `catalog.json` and
		// nothing else, so it has no business pulling list payloads. An empty
		// selection is a real selection of zero lists (distinct from `undefined`,
		// which means "no selection expressed" and syncs everything) — so this
		// resolves to the catalog file alone. Before scoping, every version poll
		// re-ran a whole-bundle delta-sync.
		const pollSource = await this.#deps.openBundleSource(
			this.#config.bundleBaseUrl,
			this.#config.pubkeyUrl,
			undefined,
			undefined,
			[],
		);
		try {
			if (pollSource.syncStats?.().reachedServer === false) {
				throw new ListsUnreachableError();
			}
			const versions: Record<string, string> = {};
			for (const entry of this.#selectedEntries(pollSource.loadCatalog())) {
				versions[entry.id] = entry.version;
			}
			return compositeVersion(versions);
		} finally {
			pollSource.dispose?.();
		}
	}

	/** The active per-list score floors: the configured thresholds, or the
	 * balanced default for every list when no selection thresholds were given. */
	#thresholds(): ListThresholds {
		return this.#selection.thresholds ?? DEFAULT_THRESHOLDS;
	}

	/** The synced bundle for the active config, delta-synced once + memoized. The
	 * pinned pubkey is fetched SAME-ORIGIN (the trust anchor), never the bundle
	 * origin. A failed sync clears the memo so a later call retries. */
	#bundleSourceFor(
		config: RuntimeConfig,
		baseUrl: string,
	): Promise<BundleSource> {
		if (this.#bundleSource === null) {
			// The Worker fetches + verifies the pinned same-origin pubkey itself; the
			// main thread never touches the bundle store (OPFS handles are Worker-only).
			//
			// The selection is handed to the sync, not just applied after it. It used
			// to be consulted only in #loadEnabledLists / #loadStreamingSources —
			// AFTER every list had already been downloaded — so /screen paid for four
			// watchlists to read one. Enabling a list later drops this memo (see
			// #reload), which re-opens with the wider selection; the content-addressed
			// store makes that a top-up of the new list's chunks, not a re-download.
			this.#bundleSource = this.#deps
				.openBundleSource(
					baseUrl,
					config.pubkeyUrl,
					undefined,
					this.#onSyncProgress,
					this.#selection.enabledLists,
				)
				.then((source) => {
					this.#syncStats = source.syncStats?.() ?? null;
					return source;
				})
				.catch((error: unknown) => {
					this.#bundleSource = null;
					throw error;
				});
		}
		return this.#bundleSource;
	}

	/** Fetch + verify the catalog for the active config: the signed BUNDLE catalog
	 * (delta-synced), the ONLY catalog path. */
	async #loadCatalog(config: RuntimeConfig): Promise<WatchlistCatalog> {
		return (
			await this.#bundleSourceFor(config, config.bundleBaseUrl)
		).loadCatalog();
	}

	/** Load + verify + build ONE list for the active config: from the materialized
	 * BUNDLE files (delta-synced), the ONLY list path. */
	async #loadList(
		config: RuntimeConfig,
		entry: WatchlistCatalogEntry,
	): Promise<LoadedWatchlist> {
		return (await this.#bundleSourceFor(config, config.bundleBaseUrl)).loadList(
			entry,
		);
	}

	/**
	 * The catalog lists the active selection covers. Without `enabledLists` that is
	 * every list; an id in `enabledLists` that is absent from the catalog is
	 * silently skipped (the catalog is the source of truth for existence); an empty
	 * enabled set selects nothing.
	 */
	#selectedEntries(
		catalog: WatchlistCatalog,
	): ReadonlyArray<WatchlistCatalogEntry> {
		const enabled = this.#selection.enabledLists;
		return enabled === undefined
			? catalog.lists
			: catalog.lists.filter((entry) => enabled.includes(entry.id));
	}

	/**
	 * Load + verify the ENABLED catalog lists, fail-closed: a verify/load failure
	 * on any single enabled list rejects the whole load (a verify failure is a
	 * security event, not degraded mode — no catch-and-skip).
	 */
	async #loadEnabledLists(config: RuntimeConfig): Promise<LoadedWatchlist[]> {
		const catalog = await this.#loadCatalog(config);
		const loaded: LoadedWatchlist[] = [];
		for (const entry of this.#selectedEntries(catalog)) {
			loaded.push(await this.#loadList(config, entry));
		}
		return loaded;
	}

	/** Load entity metadata only; vector files are fetched on each screen call. */
	async #loadStreamingSources(
		config: RuntimeConfig,
	): Promise<ReadonlyArray<StreamingListSource>> {
		const source = await this.#bundleSourceFor(config, config.bundleBaseUrl);
		if (source.loadListMetadata === undefined) {
			throw new Error(
				"streaming residency is unavailable for this bundle source",
			);
		}
		const sources: StreamingListSource[] = [];
		for (const entry of this.#selectedEntries(source.loadCatalog())) {
			const metadata = await source.loadListMetadata(entry);
			if (metadata.listId !== entry.id || metadata.version !== entry.version) {
				throw new WatchlistFormatError(
					`bundle list ${entry.id} metadata skew: catalog ${entry.version}, metadata ${metadata.listId}@${metadata.version}`,
				);
			}
			sources.push({
				listId: metadata.listId,
				version: metadata.version,
				entities: metadata.entities,
				load: () => source.loadList(entry),
			});
		}
		return sources;
	}

	async #build(
		config: RuntimeConfig,
		onStage: OnStage,
		generation: number,
	): Promise<MultiListScreeningEngine> {
		const assertCurrent = (): void => {
			if (this.#generation !== generation) {
				throw new Error("screening engine boot superseded");
			}
		};
		// Capture the config up front so the catalog/list loaders (JSON or bundle)
		// and the post-bootstrap methods (catalogLists/fetchPublishedVersion/reload)
		// see it. A failed build clears the bootstrap memo, so a retry re-runs this.
		if (this.#config !== null && !sameRuntimeConfig(this.#config, config)) {
			const previousSource = this.#bundleSource;
			this.#bundleSource = null;
			await this.#disposeBundleSource(previousSource);
		}
		this.#config = config;
		// Ask the browser to keep the model cache + private storage durable ONCE up front
		// (best-effort, guarded — a no-op where unsupported). Model weights use
		// CacheStorage; signed bundle bytes use the Worker-owned durable store.
		// Never awaited: Firefox's permission prompt would block boot until clicked.
		requestPersistentStorage();
		// MODEL FIRST. The ONNX/WASM runtime makes the largest single WebAssembly
		// allocation of the boot, and on iPhone Safari that allocation failed with
		// "[wasm] RangeError: Out of memory" when it landed on top of the verified
		// list bytes and the in-memory SQLite index. Building the embedder while the
		// tab is still empty puts that allocation where it is most likely to succeed;
		// the list/index state then grows in smaller steps afterwards. Total residency
		// is unchanged and so are all scores: only the order moved.
		onStage({ kind: "loading-model" });
		// Re-fire the stage with each download tick so the banner shows a percent
		// instead of freezing for the whole ~23 MB model download — but throttled
		// to a CHANGED rendered value. The transport meter emits per network
		// chunk; without this every chunk would re-render the banner. The precise
		// progress is preserved on the stage; only the rendered step gates the
		// emit, matching what the banner draws.
		const throttled = throttleModelProgress((progress) =>
			onStage({ kind: "loading-model", progress }),
		);
		// The idle bound is fed from the RAW sink, before throttleModelProgress.
		// The throttle deliberately drops ticks that would not change the rendered
		// value, so keying proof-of-life off it would let a moving download look
		// silent whenever it happened not to advance a whole percent.
		const idleMs = modelLoadIdleTimeoutMs(import.meta.env);
		let modelProgressTick: () => void = () => undefined;
		const onModelProgress: OnEmbedProgress = (progress) => {
			modelProgressTick();
			throttled(progress);
		};
		const embedder = this.#embedder ?? this.#deps.makeEmbedder(onModelProgress);
		this.#embedder = embedder;
		// Force the ~23 MB model download/compile now so "loading-model" reflects
		// real work and the first user query is fast. Bounded on SILENCE, not on
		// duration: a stalled CDN must reject (bootstrap clears its memo + the UI
		// errors) rather than hang, but a slow link that is still delivering bytes
		// must be allowed to finish. See MODEL_LOAD_IDLE_TIMEOUT_MS.
		const warmup = withIdleTimeout(
			embedder.embed(WARMUP_PROMPT),
			idleMs,
			// Keep the words "timed out" — the app's error registry classifies
			// bundle.timeout on that text, and losing it silently downgrades this to
			// internal.unknown ("Local screening engine unavailable").
			`loading the name-matching model timed out after ${idleMs}ms with no progress`,
		);
		modelProgressTick = warmup.tick;
		await warmup.promise;
		assertCurrent();
		// A User Timing mark so a browser lane can prove the ORDER on the real
		// build: the embedder is READY (not merely requested) before the first
		// signed-list chunk is fetched. Guarded for runtimes without User Timing.
		globalThis.performance?.mark?.(MODEL_READY_MARK);
		onStage({ kind: "downloading" });
		// Feed cold-sync per-chunk progress to the downloading banner for THIS boot
		// only. The bundle open is memoized + called once (in #loadEnabledLists →
		// #bundleSourceFor), so this sink is live exactly across that sync; cleared
		// after so reload/poll opens carry no banner sink.
		this.#onSyncProgress = (progress) =>
			onStage({ kind: "downloading", progress });
		let loaded: LoadedWatchlist[] | undefined;
		let streamingSources: ReadonlyArray<StreamingListSource> | undefined;
		try {
			if (this.#selection.residency === "streaming") {
				streamingSources = await this.#loadStreamingSources(config);
			} else {
				loaded = await this.#loadEnabledLists(config);
				// A route may claim readiness only after the immutable SQLite indexes
				// are fully initialized. This keeps Worker/WASM asset loading in boot,
				// never in the first user query.
				await Promise.all(loaded.map(({ index }) => index.ready()));
			}
		} finally {
			this.#onSyncProgress = undefined;
		}
		assertCurrent();
		const versions: Record<string, string> = {};
		for (const l of loaded ?? streamingSources ?? []) {
			versions[l.listId] = l.version;
		}
		this.#version = compositeVersion(versions);
		onStage({ kind: "verified", version: this.#version });

		const engine =
			streamingSources !== undefined
				? createStreamingMultiListScreeningEngine(
						streamingSources,
						embedder,
						this.#thresholds(),
					)
				: createMultiListScreeningEngine(
						loaded ?? [],
						embedder,
						this.#thresholds(),
					);
		this.#ready = engine;
		onStage({ kind: "ready" });
		return engine;
	}
}

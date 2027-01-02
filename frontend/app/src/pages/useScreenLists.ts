/**
 * The lists the /screen page searches: it loads them, adds the ones it left out,
 * and looks for newer copies.
 *
 * The answer on the page has to survive a change of lists. So a change is not a
 * new start: it has progress of its own, and when it fails the page goes back to
 * lists that work on this device and says what it could not get.
 */
import {
	type BootStage,
	type BundleSyncStats,
	type CatalogListInfo,
	configFromEnv,
	EngineRuntime,
	type Entity,
	engineSupport,
	type RuntimeSelection,
	type SyncProgress,
} from "@amlfilter/browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readChosenLists, saveChosenLists } from "../lib/workstation";
import {
	type BundleCacheRecovery,
	bootErrorMessage,
	bundleCacheRecovery,
	classifyBundleError,
	deviceUnsupportedMessage,
	type UserFacingBootError,
	userFacingBootError,
} from "./bootErrorMessage";
import {
	EVERY_LIST,
	EVERY_LIST_BY_TURNS,
	openingSelection,
	US_LIST_ONLY,
} from "./screenScope";

export type Phase =
	| { readonly kind: "booting"; readonly stage: BootStage }
	| { readonly kind: "ready" }
	| {
			readonly kind: "error";
			readonly message: string;
			/**
			 * Classified WHERE THE ERROR STILL IS AN ERROR.
			 *
			 * This used to hold only `message`, and the banner re-derived the copy by
			 * calling `userFacingBootError(phase.message)` on that STRING. Every
			 * `.name`-based branch in the registry is unreachable from a string, so
			 * every boot failure rendered the `internal.unknown` fallback — "Local
			 * screening engine unavailable — Close another AML-Filter tab" — no
			 * matter what actually went wrong. It is the same defect as the Worker
			 * boundary dropping the prototype, one layer further in: React state is
			 * another place a typed error gets flattened.
			 */
			readonly detail: UserFacingBootError;
			/** The in-app recovery this failure gets, also classified from the live
			 * error (a rollback/integrity refusal offers a confirmed cache clear). */
			readonly recovery: BundleCacheRecovery | null;
	  }
	// A device/browser that can't run the local engine at all (older iOS Safari /
	// locked-down WebView missing durable storage, module Workers, or safe locking). A
	// graceful dead-end detected BEFORE bootstrap — no Retry, since retrying can't
	// add a missing browser capability. Maps to future `bundle.device_unsupported`.
	| { readonly kind: "unsupported"; readonly message: string };

/** What one load of the lists brought to this device. */
export interface LoadedLists {
	readonly selection: RuntimeSelection;
	readonly entities: ReadonlyArray<Entity>;
	/** The signed catalog's lists; null when they could not be read, which the
	 * page shows as "age unknown". */
	readonly catalog: ReadonlyArray<CatalogListInfo> | null;
	readonly syncStats: BundleSyncStats | null;
}

const NOTHING_LOADED: LoadedLists = {
	selection: EVERY_LIST,
	entities: [],
	catalog: null,
	syncStats: null,
};

/** Why lists are loaded again: to search more of them, or newer copies. */
type ListsGoal = "more" | "newer";

/** A change of lists that is under way, or why it did not work out. */
export type ListsChange =
	| {
			readonly kind: "loading";
			readonly goal: ListsGoal;
			/** How much of the download is here; absent when there is none. */
			readonly percent?: number;
	  }
	| { readonly kind: "tooMany" }
	| {
			readonly kind: "failed";
			readonly goal: ListsGoal;
			readonly error: unknown;
	  };

const TOO_MANY: ListsChange = { kind: "tooMany" };

/** The signed catalog's lists, or `null` when it cannot be read — which the page
 * states as "age unknown", the honest answer. Never throws: a page that can
 * screen must still screen. */
async function readCatalog(
	runtime: EngineRuntime,
): Promise<ReadonlyArray<CatalogListInfo> | null> {
	try {
		return await runtime.catalogLists();
	} catch {
		return null;
	}
}

/** True when a device ran out of memory over several lists. One may still fit. */
export function isTooManyLists(
	{ residency }: RuntimeSelection,
	error: unknown,
): boolean {
	return (
		residency === "streaming" &&
		classifyBundleError(error) === "memory_exhausted"
	);
}

/**
 * A runtime of the page's own, released when the page REALLY leaves the DOM.
 *
 * It holds the embedder Worker, the ONNX WASM heap and the resident vectors.
 * Without the release, SPA navigation to /settings or any workstation route
 * leaves TWO live runtimes — this one plus the workstation's module-level one —
 * keeping ~2× the ~23 MB model heap for the rest of the session (an OOM trigger
 * under iOS Safari's tab budget).
 */
function usePageRuntime(): EngineRuntime {
	const runtime = useMemo(() => new EngineRuntime(), []);
	// The pending release; a ref so the StrictMode replay can cancel the one that
	// the throwaway first pass scheduled.
	const disposeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Disposal is deferred one macrotask and canceled on re-entry: StrictMode's
	// dev mount→unmount→remount replays this effect body before the zero-delay
	// timer fires, so the throwaway first pass never tears down the runtime the
	// surviving mount keeps using (the `bootedNonce` boot guard would never re-boot
	// it). On a real unmount no replay follows, the timer fires, and dispose —
	// serialized on the runtime's lifecycle queue — waits out any in-flight boot
	// before terminating its workers; the durable list cache is untouched.
	useEffect(() => {
		if (disposeTimer.current !== null) {
			clearTimeout(disposeTimer.current);
			disposeTimer.current = null;
		}
		return () => {
			disposeTimer.current = setTimeout(() => void runtime.dispose(), 0);
		};
	}, [runtime]);

	return runtime;
}

export function useScreenLists() {
	const runtime = usePageRuntime();
	// Capability preflight (once): before spawning any Worker or touching durable storage,
	// check this browser can actually run the local engine. On an unsupported
	// device the boot below would otherwise throw deep in a Worker — or, on iOS,
	// silently hang with no catchable error — so we branch to an explicit screen.
	const support = useMemo(() => engineSupport(), []);
	const [phase, setPhase] = useState<Phase>(() =>
		support.supported
			? { kind: "booting", stage: { kind: "downloading" } }
			: {
					kind: "unsupported",
					message: deviceUnsupportedMessage(support.missing),
				},
	);
	const [lists, setLists] = useState(NOTHING_LOADED);
	const [change, setChange] = useState<ListsChange | null>(null);
	// True while lists that somebody added have not been searched yet.
	const added = useRef(false);
	// Bumped by Retry: a new nonce re-fires the boot effect so a
	// boot that timed out (stalled CDN) can be re-attempted from the error banner.
	const [bootNonce, setBootNonce] = useState(0);
	const bootedNonce = useRef<number | null>(null);
	const alive = useRef(true);

	// Re-arm `alive` on mount and disarm on unmount. The mount re-arm matters
	// under React 18 StrictMode, whose dev mount→unmount→remount would otherwise
	// leave `alive.current` stuck `false` after the throwaway first pass — which
	// would silently swallow the boot's resolve/reject on the real (second) mount.
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

	// The lists are loaded. Read the catalog before saying "ready": a result has
	// to say which lists it left out from the very first search.
	const showReady = useCallback(
		async (selection: RuntimeSelection) => {
			const catalog = await readCatalog(runtime);
			if (alive.current) {
				setLists({
					selection,
					entities: runtime.engine()?.allEntities() ?? [],
					catalog,
					syncStats: runtime.syncStats?.() ?? null,
				});
				setPhase({ kind: "ready" });
			}
		},
		[runtime],
	);

	// A verify/format/model failure aborts the load fail-closed; surface the cause
	// so a bad signature or stalled model is diagnosable from the banner alone.
	const showError = useCallback((error: unknown) => {
		if (alive.current) {
			setPhase({
				kind: "error",
				message: bootErrorMessage(error),
				detail: userFacingBootError(error),
				recovery: bundleCacheRecovery(error),
			});
		}
	}, []);

	const boot = useCallback(
		async (selection: RuntimeSelection) => {
			// Materialize the lists now so "Ready" means the SQLite Worker,
			// sqlite-vector runtime, and vectors are already local; typing a name can
			// never trigger a network request.
			await runtime.bootstrap(
				configFromEnv(import.meta.env),
				(stage) => setPhase({ kind: "booting", stage }),
				selection,
			);
			await showReady(selection);
		},
		[runtime, showReady],
	);

	const start = useCallback(async () => {
		const selection = await openingSelection(readChosenLists);
		if (!alive.current) return; // the page was left, and its runtime released
		try {
			await boot(selection);
		} catch (error) {
			if (!isTooManyLists(selection, error)) throw error;
			setChange(TOO_MANY);
			await boot(US_LIST_ONLY);
		}
	}, [boot]);

	// Each boot attempt has a nonce; this effect boots a nonce at most once (so
	// StrictMode's replay never double-boots), and Retry bumps the nonce to run
	// the boot again.
	useEffect(() => {
		// An unsupported device never boots: the preflight already routed to the
		// unsupported screen, and spawning the engine Worker would only throw/hang.
		if (!support.supported || bootedNonce.current === bootNonce) {
			return;
		}
		bootedNonce.current = bootNonce;
		start().catch(showError);
	}, [bootNonce, support.supported, start, showError]);

	const retryBoot = useCallback(() => {
		// Re-arm the booting banner; bumping the nonce re-runs the boot effect for
		// a nonce it has not booted, which calls bootstrap again (the runtime
		// cleared its memo when the prior attempt rejected).
		setPhase({ kind: "booting", stage: { kind: "downloading" } });
		setBootNonce((n) => n + 1);
	}, []);

	/** Go on with lists that work here, and say why there are no others. */
	const goBackTo = useCallback(
		async (selection: RuntimeSelection, why: ListsChange) => {
			added.current = false;
			try {
				await runtime.reload(selection);
				await showReady(selection);
			} catch (error) {
				showError(error);
			}
			setChange(why);
		},
		[runtime, showReady, showError],
	);
	const goBackToUsList = useCallback(
		() => goBackTo(US_LIST_ONLY, TOO_MANY),
		[goBackTo],
	);

	// Load lists again over the same warm model. The answer on the page stays.
	const changeLists = useCallback(
		async (goal: ListsGoal, next: RuntimeSelection) => {
			const count = ({ fetched, total }: SyncProgress) => {
				const percent = Math.round((100 * fetched) / total);
				setChange((now) =>
					now?.kind === "loading" && now.percent === percent
						? now // nothing new to draw
						: { kind: "loading", goal, percent },
				);
			};
			setChange({ kind: "loading", goal });
			try {
				// A reload lets go of the lists in use. So ask the website first: when it
				// does not answer, they stay, and a phone can still search them offline.
				await runtime.fetchPublishedVersion();
			} catch (error) {
				setChange({ kind: "failed", goal, error });
				return;
			}
			try {
				await runtime.reload(next, count);
				added.current = goal === "more";
				await showReady(next);
				setChange(null);
			} catch (error) {
				await (isTooManyLists(next, error)
					? goBackToUsList()
					: goBackTo(lists.selection, { kind: "failed", goal, error }));
			}
		},
		[runtime, lists.selection, showReady, goBackTo, goBackToUsList],
	);
	const addEveryList = useCallback(
		() => void changeLists("more", EVERY_LIST_BY_TURNS),
		[changeLists],
	);
	const lookForNewer = useCallback(
		() => void changeLists("newer", lists.selection),
		[changeLists, lists.selection],
	);

	/** Call it with the lists a search went through. If somebody just added them,
	 * they become the choice for the whole app. Not before that: a phone that they
	 * are too much for must not start with them the next time. */
	const keepIfAdded = useCallback((searched: ReadonlyArray<string>) => {
		if (!added.current) return;
		added.current = false;
		saveChosenLists(searched).catch((error: unknown) =>
			console.warn("could not save the chosen lists:", String(error)),
		);
	}, []);

	return {
		runtime,
		phase,
		lists,
		change,
		retryBoot,
		addEveryList,
		lookForNewer,
		goBackToUsList,
		keepIfAdded,
	};
}

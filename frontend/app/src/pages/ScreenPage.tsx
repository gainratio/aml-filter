import type {
	BootStage,
	BundleSyncStats,
	CatalogListInfo,
	Entity,
	Match,
	MultiListScreeningEngine,
	RuntimeSelection,
} from "@amlfilter/browser";
import type { TFunction } from "i18next";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import { CacheRecovery } from "../components/CacheRecovery";
import {
	CoverageActions,
	SearchAllButton,
} from "../components/CoverageActions";
import { CoverageNote } from "../components/CoverageNote";
import { Footer } from "../components/Footer";
import { SigningKeyNotice } from "../components/SigningKeyNotice";
import {
	listAgeText,
	listDates,
	listLimits,
	listNames,
} from "../lib/coverageText";
import { FIRST_VISIT_MB } from "../lib/firstVisit";
import { formatBytes } from "../lib/formatBytes";
import { type ListCoverage, listCoverage } from "../lib/listCoverage";
import { listName } from "../lib/plainLabels";
import { useHourlyRefresh } from "../lib/useHourlyRefresh";
import { DossierCard, dossierFromMatch } from "./DossierCard";
import { EntityDirectory } from "./EntityDirectory";
import { ListsStatus } from "./ListsStatus";
import { isUsListOnly, splitCatalog } from "./screenScope";
import {
	LEVEL,
	partitionForPresentation,
	passesStrictness,
	STRICTNESS_LEVELS,
	type Strictness,
	type StrictnessLevel,
} from "./strictness";
import {
	isTooManyLists,
	type LoadedLists,
	type Phase,
	useScreenLists,
} from "./useScreenLists";

// The backend-free screening page. On mount it syncs the signed watchlist
// bundle (ed25519-verified, fail-closed) and warms the MiniLM embedder in a
// Web Worker; then it SEARCHES the verified lists entirely in-tab as you type.
// Which lists depends on the device — see ./screenScope.
// No FastAPI on this path. With an empty box it browses the whole list so a
// visitor immediately sees who is on it; typing surfaces ranked matches with a
// full dossier + the explainable score. The admin pages keep their own
// DB-backed flow — this is the public, in-browser tier.

// Maps each boot stage to its `screen`-namespace translation key. The
// with-progress and without-progress banners share the same base key per stage,
// so the wording stays consistent.
const STAGE_KEY: Readonly<Record<BootStage["kind"], string>> = {
	downloading: "boot.downloading",
	verified: "boot.verified",
	"loading-model": "boot.loadingModel",
	ready: "boot.ready",
};

/**
 * How many matches one search asks the engine for. Exported because the recall
 * harness measures with this exact value — see
 * frontend/packages/amlfilter-publisher/src/recall/screenParams.ts, and the pin
 * in ./recallParity.test.ts that fails when the two drift apart.
 */
export const SEARCH_K = 25;
const DEBOUNCE_MS = 180;

/** One list's name and age. It sits above the search box, so the reader has met
 * it before any result; the result repeats it when the list is too old. */
function ScreenedListAge({
	list,
	label,
	t,
}: {
	readonly list: CatalogListInfo | null;
	readonly label: string;
	readonly t: TFunction;
}) {
	const age = listAgeText(list, t);
	return (
		<p
			className={
				age.outOfDate
					? "screen-list-age screen-list-age--stale"
					: "screen-list-age"
			}
		>
			{age.outOfDate && (
				<span aria-hidden="true" className="screen-list-age__icon">
					⚠
				</span>
			)}
			{`${label} · ${age.text}`}
		</p>
	);
}

/** One age line per list the search covers; one "age unknown" line when the
 * catalog could not be read, or when it has none of the lists chosen here. */
function ListAges({
	lists,
	selection,
	t,
}: {
	readonly lists: ReadonlyArray<CatalogListInfo>;
	readonly selection: RuntimeSelection;
	readonly t: TFunction;
}) {
	const [only, ...others] = selection.enabledLists ?? [];
	if (lists.length === 0) {
		const label =
			only !== undefined && others.length === 0
				? listName(only, t)
				: t("scope.listsLabel");
		return <ScreenedListAge list={null} label={label} t={t} />;
	}
	return (
		<>
			{lists.map((list) => (
				<ScreenedListAge
					key={list.id}
					list={list}
					label={listName(list.id, t, list.title)}
					t={t}
				/>
			))}
		</>
	);
}

/** Shows whether the watchlist bundle was delta-patched, served from local cache,
 * or freshly synced from origin. */
function SyncStatusLine({
	stats,
	t,
}: {
	readonly stats: BundleSyncStats | null;
	readonly t: TFunction;
}) {
	if (
		stats === null ||
		(stats.chunksFetched === 0 && stats.chunksReused === 0)
	) {
		return null;
	}
	const text =
		stats.chunksFetched > 0 && stats.chunksReused > 0
			? t("sync.patchApplied", {
					fetched: stats.chunksFetched,
					reused: stats.chunksReused,
				})
			: stats.chunksFetched === 0
				? t("sync.cached", { reused: stats.chunksReused })
				: t("sync.initial", { fetched: stats.chunksFetched });
	return (
		<p
			className="screen-list-age screen-sync-status"
			data-testid="screen-sync-status"
		>
			{text}
		</p>
	);
}

/** Says which lists the search covers, and under that what can be done about the
 * ones it leaves out (`children`). */
function ScopeLine({
	lists,
	selection,
	children,
	t,
}: {
	readonly lists: ReadonlyArray<CatalogListInfo>;
	readonly selection: RuntimeSelection;
	readonly children: ReactNode;
	readonly t: TFunction;
}) {
	const names = lists.map((l) => listName(l.id, t, l.title));
	const covers =
		names.length === 0
			? t("scope.allUnknown")
			: t("scope.all", { count: names.length, names: names.join(", ") });
	return (
		<div className="screen-scope">
			<p>
				{isUsListOnly(selection) ? t("scope.usOnly") : covers}
				{selection.residency === "streaming" && (
					<span className="screen-scope__note">
						{" "}
						{t("scope.streamingNote")}
					</span>
				)}
			</p>
			{children}
		</div>
	);
}

const EXAMPLE_QUERIES = ["Ivan Fakovich", "fakovic", "Olga", "bank"] as const;

// The strictness levels (named floors/gates/display lines with their declared
// ranges and rationale) and the gate/partition helpers live in ./strictness —
// a pure, unit-tested module. This is a SEARCH-LAYER control only: it never
// touches the parity-locked scoring contract. Balanced withholds unqualified
// sub-line nearest neighbours; Lenient remains the explicit show-everything
// option.

// The outcome of one screen call. A rejection is a FIRST-CLASS state, not a
// dropped promise: an unscreened name must never fall through to the no-match
// (clear) render. `matches` carries a completed screen; `error` a failed one.
type SearchOutcome =
	| {
			readonly kind: "matches";
			readonly matches: ReadonlyArray<Match>;
			/** Id to version of every list this search went through, hit or not. */
			readonly listsSearched: Readonly<Record<string, string>>;
			readonly ms: number;
			/**
			 * The engine returned a FULL quota of `SEARCH_K` candidates, so the
			 * ranked list was cut off and more may sit below the last card. Read
			 * from the engine's raw return, BEFORE the strictness gate — the cut-off
			 * happens in the engine, so filtering afterwards cannot reveal or hide it.
			 */
			readonly capped: boolean;
	  }
	| { readonly kind: "error"; readonly message: string };

/** Everything an answer depends on; a new one is made whenever any part changes. */
interface Question {
	readonly name: string;
	/** `YYYY-MM-DD`, or empty when none was given. */
	readonly dob: string;
	readonly level: StrictnessLevel;
	readonly lists: LoadedLists;
}

interface Answer {
	readonly question: Question;
	readonly outcome: SearchOutcome;
}

/**
 * The same name, date of birth and strictness. Only then may an answer stand
 * under the question: for another name it would read as a false all-clear. Other
 * lists do not make it wrong, since an answer says itself which ones it covers.
 */
function isSameSearch(a: Question, b: Question): boolean {
	return a.name === b.name && a.dob === b.dob && a.level === b.level;
}

// A screen call that rejects mid-session must be shown as a hard error, never as
// a clear — an unscreened name is NOT a cleared name. This surfaces the cause
// (so a crashed worker / model fault is diagnosable) into the `results.searchError`
// copy, which frames it as uncleared and tells the user how to retry.
function errorDetail(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Puts one question to the engine. */
async function search(
	engine: MultiListScreeningEngine,
	{ name, dob, level }: Question,
): Promise<Extract<SearchOutcome, { kind: "matches" }>> {
	const result = await engine.screen({
		name,
		// A native date input is already ISO `YYYY-MM-DD`; omit when empty so
		// the scorer never sees a blank dob (which it would treat as null).
		...(dob.length > 0 ? { dob } : {}),
		threshold: level.floor,
		k: SEARCH_K,
	});
	return {
		kind: "matches",
		matches: result.matches.filter((m) => passesStrictness(m, name, level)),
		listsSearched: result.lists_searched,
		ms: result.execution_time_ms,
		capped: result.matches.length === SEARCH_K,
	};
}

export function ScreenPage() {
	const { t } = useTranslation("screen");
	useHourlyRefresh();
	const {
		runtime,
		phase,
		lists,
		change,
		retryBoot,
		addEveryList,
		lookForNewer,
		goBackToUsList,
		keepIfAdded,
	} = useScreenLists();
	const [query, setQuery] = useState("");
	// Optional date-of-birth filter. A native date input's value is already
	// `YYYY-MM-DD`, which flows straight into the engine's `dob` (normalized to
	// ISO before the parity-locked dob_match scorer). Empty = no dob supplied.
	const [dob, setDob] = useState("");
	const [strictness, setStrictness] = useState<Strictness>("balanced");
	const name = query.trim();
	const question = useMemo<Question>(
		() => ({ name, dob, level: LEVEL[strictness], lists }),
		[name, dob, strictness, lists],
	);
	const [answer, setAnswer] = useState<Answer | null>(null);
	// The screen in flight, so a new query waits for it and a superseded one is
	// skipped rather than queued (a streaming search takes seconds).
	const inflight = useRef<Promise<void>>(Promise.resolve());
	const seq = useRef(0);

	const ask = useCallback(
		async (asked: Question) => {
			const mine = ++seq.current;
			const previous = inflight.current;
			let done: () => void = () => {};
			inflight.current = new Promise<void>((resolve) => {
				done = resolve;
			});
			await previous;
			const engine = runtime.engine();
			// Null while other lists load; the question is asked again after that.
			if (engine === null || mine !== seq.current) {
				done();
				return;
			}
			const reply = (outcome: SearchOutcome) => {
				if (mine === seq.current) setAnswer({ question: asked, outcome });
			};
			try {
				const outcome = await search(engine, asked);
				reply(outcome);
				keepIfAdded(Object.keys(outcome.listsSearched));
			} catch (error) {
				if (isTooManyLists(asked.lists.selection, error)) {
					void goBackToUsList();
					return;
				}
				// Fail LOUD, never silent: a dropped screen rejection would leave the
				// page at "Searching…" for good. Surface a visible error for this exact
				// question instead.
				reply({
					kind: "error",
					message: t("results.searchError", { detail: errorDetail(error) }),
				});
			} finally {
				done();
			}
		},
		[runtime, keepIfAdded, goBackToUsList, t],
	);

	useEffect(() => {
		if (phase.kind !== "ready") {
			return;
		}
		if (question.name.length === 0) {
			seq.current += 1; // drop a search that still waits for its turn
			return;
		}
		const timer = setTimeout(() => void ask(question), DEBOUNCE_MS);
		return () => clearTimeout(timer);
	}, [question, phase.kind, ask]);

	const { selected, leftOut } = splitCatalog(
		lists.catalog ?? [],
		lists.selection,
	);
	// An answer stays while other lists load or are searched; a new name, date or
	// strictness takes it off the page at once.
	const shown =
		answer !== null && isSameSearch(answer.question, question) ? answer : null;
	const wayOut = (coverage: ListCoverage) => (
		<ListsStatus
			change={change}
			missing={leftOut}
			searching={shown?.question === question ? undefined : selected}
		>
			<CoverageActions
				coverage={coverage}
				reachedWebsite={
					change === null ? lists.syncStats?.reachedServer !== false : null
				}
				onSearchAll={addEveryList}
				onLookForNewer={lookForNewer}
			/>
		</ListsStatus>
	);

	return (
		<div className="screen-page">
			<h1>{t("header.title")}</h1>
			<SigningKeyNotice />
			<p className="screen-page__lede">{t("header.lede")}</p>

			<BootBanner
				phase={phase}
				onRetry={retryBoot}
				onClearCache={() => runtime.clearListCache()}
			/>

			{phase.kind === "ready" && (
				<>
					<ScopeLine lists={selected} selection={lists.selection} t={t}>
						{/* Once there is a result, the result offers this. */}
						{name.length === 0 && (
							<ListsStatus change={change} missing={leftOut}>
								{lists.selection.enabledLists !== undefined &&
									(lists.catalog === null || leftOut.length > 0) && (
										<SearchAllButton
											total={lists.catalog?.length ?? 0}
											missing={leftOut}
											onClick={addEveryList}
										/>
									)}
							</ListsStatus>
						)}
					</ScopeLine>
					<ListAges lists={selected} selection={lists.selection} t={t} />
					<SyncStatusLine stats={lists.syncStats} t={t} />
				</>
			)}

			<input
				className="screen-search"
				type="search"
				placeholder={t("search.placeholder")}
				aria-label={t("search.ariaLabel")}
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				disabled={phase.kind !== "ready"}
			/>

			<div className="screen-dob">
				<label className="screen-dob__label" htmlFor="screen-dob-input">
					{t("dob.label")}
				</label>
				<input
					id="screen-dob-input"
					className="screen-dob__input"
					type="date"
					value={dob}
					onChange={(event) => setDob(event.target.value)}
					disabled={phase.kind !== "ready"}
				/>
			</div>

			<StrictnessControl
				value={strictness}
				onChange={setStrictness}
				disabled={phase.kind !== "ready"}
			/>

			<div className="screen-examples">
				<span className="screen-examples__label">{t("examples.label")}</span>
				{EXAMPLE_QUERIES.map((example) => (
					<button
						key={example}
						type="button"
						className="screen-chip"
						disabled={phase.kind !== "ready"}
						onClick={() => setQuery(example)}
					>
						{example}
					</button>
				))}
			</div>

			{(phase.kind === "ready" || shown !== null) && (
				<Results
					name={name}
					entities={lists.entities}
					answer={shown}
					wayOut={wayOut}
					waiting={<ListsStatus change={change} missing={leftOut} />}
				/>
			)}
			<Footer />
		</div>
	);
}

// The level reached by an arrow key from the current one (Left/Up ←, Right/Down →),
// clamped at the ends. Returns null for any other key (no selection change).
function arrowTarget(current: Strictness, key: string): Strictness | null {
	const i = STRICTNESS_LEVELS.findIndex((l) => l.level === current);
	if (key === "ArrowRight" || key === "ArrowDown") {
		return (
			STRICTNESS_LEVELS[Math.min(i + 1, STRICTNESS_LEVELS.length - 1)]?.level ??
			null
		);
	}
	if (key === "ArrowLeft" || key === "ArrowUp") {
		return STRICTNESS_LEVELS[Math.max(i - 1, 0)]?.level ?? null;
	}
	return null;
}

// An accessible segmented control that reads like a 3-stop "match strictness"
// slider. radiogroup + role="radio" stops, arrow-key navigation, disabled while
// the bundle/model is still booting. Selecting a stop re-runs search live.
function StrictnessControl({
	value,
	onChange,
	disabled,
}: {
	readonly value: Strictness;
	readonly onChange: (next: Strictness) => void;
	readonly disabled: boolean;
}) {
	const { t } = useTranslation("screen");
	const onKeyDown = (event: ReactKeyboardEvent) => {
		const next = arrowTarget(value, event.key);
		if (next !== null) {
			event.preventDefault();
			onChange(next);
		}
	};
	return (
		<div className="screen-strictness">
			<span className="screen-strictness__caption">
				{t("strictness.caption")}
			</span>
			<div
				className="screen-strictness__track"
				role="radiogroup"
				aria-label={t("strictness.ariaLabel")}
			>
				{STRICTNESS_LEVELS.map((level) => (
					// biome-ignore lint/a11y/useSemanticElements: this is a custom segmented "slider" — a native radio can't carry the active-segment styling or the single-tabstop arrow-key roving used here; the ARIA radiogroup/radio pattern is the correct equivalent
					<button
						key={level.level}
						type="button"
						role="radio"
						aria-checked={value === level.level}
						tabIndex={value === level.level ? 0 : -1}
						className="screen-strictness__stop"
						disabled={disabled}
						onClick={() => onChange(level.level)}
						onKeyDown={onKeyDown}
					>
						{t(`strictness.levels.${level.level}`)}
					</button>
				))}
			</div>
			<span className="screen-strictness__hint">{t("strictness.hint")}</span>
		</div>
	);
}

function BootBanner({
	phase,
	onRetry,
	onClearCache,
}: {
	readonly phase: Phase;
	readonly onRetry: () => void;
	/** Drop the cached signed lists + their rollback floor (never customer data). */
	readonly onClearCache: () => Promise<void>;
}) {
	const { t } = useTranslation("screen");
	if (phase.kind === "ready") {
		return null;
	}
	if (phase.kind === "unsupported") {
		// A graceful dead-end: no Retry, because retrying can't add a missing
		// browser capability. role="alert" so assistive tech announces it.
		return (
			<div className="screen-banner screen-banner--unsupported" role="alert">
				<span>{phase.message}</span>
			</div>
		);
	}
	if (phase.kind === "error") {
		// The CLASSIFIED title + recovery (from the live error object), with the
		// app's ONE "Could not load the sanctions lists: <cause>" wrapper kept as
		// the technical detail. Both are contracts: bootErrorMessage.ts states the
		// wrapper is the single user-facing framing for a load failure, and
		// screen-cold-blocked.spec.ts asserts that substring. Classifying early
		// fixed the title; it must not cost the wrapper.
		const safeError = { ...phase.detail, technicalDetail: phase.message };
		return (
			<div
				className="screen-banner screen-banner--error"
				role="alert"
				aria-live="assertive"
			>
				<div className="screen-banner__copy">
					<strong>{safeError.title}</strong>
					<p>{safeError.recovery}</p>
					<details className="screen-banner__details">
						<summary>Technical details</summary>
						<code>{safeError.technicalDetail}</code>
					</details>
					{phase.recovery !== null && (
						<CacheRecovery
							kind={phase.recovery}
							onClear={onClearCache}
							onCleared={onRetry}
						/>
					)}
				</div>
				<button
					type="button"
					className="screen-banner__retry"
					onClick={onRetry}
				>
					{t("boot.retry")}
				</button>
			</div>
		);
	}
	return (
		<div className="screen-banner screen-banner--booting" role="status">
			<span>{stageMessage(phase.stage, t)}</span>
			{isFirstRunDownload(phase.stage) ? (
				<span className="screen-banner__note">
					{t("boot.firstRunNote", { firstVisitMb: FIRST_VISIT_MB })}
				</span>
			) : null}
		</div>
	);
}

/**
 * True for the two stages that actually move bytes on a cold boot. A first-time
 * visitor waits ~11s on broadband and much longer on a phone, so those two
 * stages carry the payoff note ("downloaded once, then screening stays in the tab"). The
 * instant stages don't: promising a one-time download next to a verify step
 * that transfers nothing is noise, especially on a warm reload.
 */
function isFirstRunDownload(stage: BootStage): boolean {
	return (
		(stage.kind === "downloading" && stage.progress !== undefined) ||
		stage.kind === "loading-model"
	);
}

/** The model-load progress the engine reports, read off the stage contract so
 * this page does not widen the package's export surface. */
type ModelProgress = NonNullable<
	Extract<BootStage, { kind: "loading-model" }>["progress"]
>;

/**
 * The model line. A percentage whenever the download has an honest denominator;
 * otherwise bytes loaded — a server that withholds `content-length` gives no
 * total, and a fabricated one is worse than none. Either way the line MOVES:
 * this ~23 MB download used to be the only frozen phase of the cold boot.
 */
function modelMessage(progress: ModelProgress, t: TFunction): string {
	const label = t("boot.loadingModel");
	if (progress.pct === undefined) {
		return t("boot.loadingModelBytes", {
			label,
			size: formatBytes(progress.loaded),
		});
	}
	return t("boot.loadingModelProgress", {
		label,
		pct: Math.round(progress.pct),
	});
}

// The banner line for a stage.
function stageMessage(stage: BootStage, t: TFunction): string {
	if (stage.kind === "loading-model" && stage.progress !== undefined) {
		return modelMessage(stage.progress, t);
	}
	// The cold sync on /screen is ~769 chunks / ~28 MB (OFAC SDN only; the full
	// four-list bundle is 1,296 / ~46.7 MB). Report BOTH how far along it is
	// and how much has actually arrived: the percentage comes from exact chunk
	// counts, and the megabytes are bytes genuinely transferred — neither is an
	// extrapolated guess at a total we don't know yet.
	if (stage.kind === "downloading" && stage.progress !== undefined) {
		const { fetched, total, bytes } = stage.progress;
		return t("boot.downloadingProgress", {
			label: t("boot.downloading"),
			pct: total > 0 ? Math.round((fetched / total) * 100) : 0,
			size: formatBytes(bytes),
		});
	}
	return t(STAGE_KEY[stage.kind]);
}

/** What can be done about a search that fell short, or is being done. */
type WayOut = (coverage: ListCoverage) => ReactNode;

interface ResultsProps {
	readonly name: string;
	readonly entities: ReadonlyArray<Entity>;
	/** Null until the search has its answer. */
	readonly answer: Answer | null;
	readonly wayOut: WayOut;
	/** What else there is to say while the visitor waits for the answer. */
	readonly waiting: ReactNode;
}

function Results({ name, entities, answer, wayOut, waiting }: ResultsProps) {
	const { t } = useTranslation("screen");
	// Empty box → browse the whole list (a directory, no scores).
	if (name.length === 0) {
		return <EntityDirectory entities={entities} />;
	}
	if (answer === null) {
		return (
			<div className="screen-banner" role="status">
				<p>{t("results.searching")}</p>
				{waiting}
			</div>
		);
	}
	const {
		question: { level, lists },
		outcome: search,
	} = answer;
	// A failed screen is a hard, visible error — never a silent clear. role="alert"
	// so assistive tech announces it, and the stale/empty result is replaced.
	if (search.kind === "error") {
		return (
			<div className="screen-results screen-results--error" role="alert">
				{search.message}
			</div>
		);
	}
	const coverage = listCoverage(search.listsSearched, lists.catalog);
	// Matches at/above the level's display line lead as primary cards. Balanced
	// discloses a weaker candidate only when an exact published-name token makes
	// it independently actionable; unqualified nearest-neighbour noise is not
	// advertised as a lead. At Lenient and Strict the line is 0, so every match
	// is primary — unchanged.
	const { primary, lowConfidence } = partitionForPresentation(
		search.matches,
		name,
		level,
	);
	const levelLabel = t(`strictness.levels.${level.level}`);
	return (
		<section className="screen-results" aria-live="polite">
			{primary.length === 0 ? (
				<NoMatch
					name={name}
					strict={level.level === "strict"}
					coverage={coverage}
					weakerFound={search.matches.length > 0}
					wayOut={wayOut}
				/>
			) : (
				<>
					<p className="screen-results__count">
						{t("results.matchCount", {
							n: primary.length,
							suffix: primary.length === 1 ? "" : "es",
							level: levelLabel,
							ms: search.ms,
						})}
					</p>
					<CoverageNote coverage={coverage}>{wayOut(coverage)}</CoverageNote>
					<ul className="screen-results__list">
						{primary.map((match) => (
							<DossierCard
								key={match.entity_id}
								dossier={dossierFromMatch(match)}
							/>
						))}
					</ul>
				</>
			)}
			{lowConfidence.length > 0 && (
				<details className="screen-results__low">
					<summary className="screen-results__low-summary">
						{t("results.lowConfidenceCount", {
							n: lowConfidence.length,
							suffix: lowConfidence.length === 1 ? "" : "s",
							level: levelLabel,
						})}
					</summary>
					<ul className="screen-results__list">
						{lowConfidence.map((match) => (
							<DossierCard
								key={match.entity_id}
								dossier={dossierFromMatch(match)}
							/>
						))}
					</ul>
				</details>
			)}
			{/*
			 * A capped list looks exactly like a complete one: 25 near-identical
			 * cards with nothing to say whether that is all of them. The engine
			 * reports no total, so this states the cut-off and nothing more — never
			 * "25 of N", which would be a number nobody measured. It names the
			 * candidates COMPARED, not cards shown: the threshold may keep only one
			 * of the 25, and "showing 25" next to "1 potential match" is false.
			 */}
			{search.capped && (primary.length > 0 || lowConfidence.length > 0) && (
				<p className="screen-results__capped">
					{t("results.capped", { n: SEARCH_K })}
				</p>
			)}
		</section>
	);
}

/**
 * The answer when nothing counts as a match. It looks clear only after a search
 * of every list, none of them out of date, that turned up nothing weaker either.
 * Strict never looks clear, because it hides weaker matches. Any other "no match"
 * says what is missing: a reader takes a green box for "this person is on no
 * sanctions list".
 */
function NoMatch({
	name,
	strict,
	coverage,
	weakerFound,
	wayOut,
}: {
	readonly name: string;
	readonly strict: boolean;
	readonly coverage: ListCoverage;
	/** True when some names came close, but not close enough to count. */
	readonly weakerFound: boolean;
	readonly wayOut: WayOut;
}) {
	const { t } = useTranslation("screen");
	const { kind, searched } = coverage;
	const noMatch = t(weakerFound ? "results.noCloseMatch" : "results.noMatch", {
		query: name,
		count: searched.length,
		lists: listNames(searched, t),
	});
	const answer = strict ? `${noMatch} ${t("results.strictHides")}` : noMatch;
	if (kind !== "full") {
		return (
			<CoverageNote
				coverage={coverage}
				lead={searched.length === 0 ? undefined : answer}
			>
				{wayOut(coverage)}
			</CoverageNote>
		);
	}
	const clear = !strict && !weakerFound;
	return (
		<div className={clear ? "screen-results--clear" : "screen-results__none"}>
			<p>
				{clear && <span aria-hidden="true">✓ </span>}
				{answer}
			</p>
			<p>{t("common:coverage.listDates", { dates: listDates(searched, t) })}</p>
			<p>{listLimits(searched, t)}</p>
		</div>
	);
}

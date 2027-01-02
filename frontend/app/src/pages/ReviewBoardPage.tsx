/**
 * Review / case board — institutional sanctions screening triage, scoring
 * evidence inspection, and local-first FinCEN SAR regulatory reporting.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DueCheck } from "../components/DueCheck";
import { Pager } from "../components/Pager";
import { ShortChecksNote } from "../components/ShortChecksNote";
import {
	apiClient,
	type CreateSarPayload,
	type MatchTier,
	type ReviewMatch,
	type ReviewResolutionStatus,
	type SarRecord,
	type SarSender,
} from "../lib/api";
import {
	dueCustomers,
	EMPTY_BOOK,
	readCustomerBook,
} from "../lib/customerBook";
import { searchedIds } from "../lib/listCoverage";
import { resolutionLabel, tierLabel } from "../lib/plainLabels";
import {
	belongsTo,
	isSameQueue,
	QUEUES,
	type QueueView,
	type ReviewFilter,
} from "../lib/reviewQueues";
import { lastSender, reportAbout } from "../lib/sarRegistry";
import { checkedLists, NO_CHECK_ON_RECORD } from "../lib/screeningWords";
import { onRescreen } from "../lib/sync";
import { useHourlyRefresh } from "../lib/useHourlyRefresh";
import {
	type HistoryEntry,
	MatchRow,
	type ResolveDraft,
} from "./ReviewMatchRow";
import { SarFilingModal } from "./SarFilingModal";
import { SarRegistryPanel } from "./SarRegistryPanel";

const REVIEW_NAMESPACES = ["review", "common"] as const;

const TIER_FILTERS: MatchTier[] = ["STRONG", "POSSIBLE", "WEAK"];

const STATUS_FILTERS: ReviewResolutionStatus[] = [
	"PENDING",
	"TRUE_POSITIVE",
	"FALSE_POSITIVE",
	"RESOLVED",
];

/** More rows make the page slow on a phone, and nobody decides more in one go. */
const ROWS_PER_PAGE = 50;

/** What the reviewer is working through. */
interface Worklist {
	readonly filter: ReviewFilter;
	readonly page: number;
	/** Decided since the filter was chosen. These rows stay where they are, so a
	 * slip can be put right and the next page skips nobody. */
	readonly decided: ReadonlySet<string>;
}

function startOf(filter: ReviewFilter): Worklist {
	return { filter, page: 0, decided: new Set() };
}

type QueueTabId = keyof typeof QUEUES | "SARS";

const VIEW_OPTIONS: { value: QueueView; labelKey: string }[] = [
	{ value: "ALL", labelKey: "filters.view.options.all" },
	{ value: "NEEDS_REVIEW", labelKey: "filters.view.options.needsReview" },
	{ value: "CHANGED", labelKey: "filters.view.options.changed" },
];

/** Where the form starts: from the decision that stands, if there is one. Nothing
 * is suggested for a listed name with every word of the customer's: that one is
 * for a person to decide. */
function freshDraft({
	resolution_status,
	named_as,
}: ReviewMatch): ResolveDraft {
	const suggested = named_as === null ? "FALSE_POSITIVE" : "";
	return {
		disposition:
			resolution_status === "PENDING" ? suggested : resolution_status,
		reviewer_id: "",
		review_notes: "",
	};
}

function errorMessage(err: unknown, fallback: string): string {
	return err instanceof Error ? err.message : fallback;
}

export function ReviewBoardPage() {
	const { t } = useTranslation(REVIEW_NAMESPACES);
	useHourlyRefresh();
	const [matches, setMatches] = useState<ReviewMatch[]>([]);
	const [sars, setSars] = useState<SarRecord[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [worklist, setWorklist] = useState(() => startOf(QUEUES.ALL));
	const [panel, setPanel] = useState<"CASES" | "SARS">("CASES");
	const [drafts, setDrafts] = useState<Record<string, ResolveDraft>>({});
	const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);
	const [history, setHistory] = useState<Record<string, HistoryEntry>>({});
	const [sarModalMatch, setSarModalMatch] = useState<ReviewMatch | null>(null);
	const [book, setBook] = useState(EMPTY_BOOK);
	const heading = useRef<HTMLHeadingElement>(null);

	const loadSars = useCallback(async () => {
		if (typeof apiClient.listSars !== "function") return;
		try {
			setSars(await apiClient.listSars());
		} catch {
			// Non-fatal in mock environments without SAR store
		}
	}, []);

	const loadMatches = useCallback(async () => {
		try {
			setError(null);
			setMatches(await apiClient.listReviewMatches());
		} catch (err) {
			setError(errorMessage(err, t("status.loadFailed")));
		} finally {
			setLoading(false);
		}
	}, [t]);

	useEffect(() => {
		loadMatches();
	}, [loadMatches]);

	useEffect(() => {
		loadSars();
	}, [loadSars]);

	const loadBook = useCallback(
		() =>
			readCustomerBook().then(setBook, (err: unknown) =>
				setError(errorMessage(err, t("status.loadFailed"))),
			),
		[t],
	);

	useEffect(() => {
		void loadBook();
	}, [loadBook]);

	// What a check found belongs on the page as soon as it is over.
	useEffect(
		() =>
			onRescreen(async () => {
				await Promise.all([loadMatches(), loadBook()]);
			}),
		[loadMatches, loadBook],
	);

	const show = (filter: ReviewFilter) => {
		setPanel("CASES");
		setWorklist(startOf(filter));
	};

	const turnTo = (page: number) => {
		setWorklist((prev) => ({ ...prev, page }));
		heading.current?.focus();
	};

	const draftFor = (match: ReviewMatch): ResolveDraft =>
		drafts[match.match_id] ?? freshDraft(match);

	/** The names on the latest report; who decided this match signs for it. */
	const senderFor = (match: ReviewMatch): SarSender => {
		const names = lastSender(sars);
		const officer = draftFor(match).reviewer_id || match.reviewer_id;
		return officer ? { ...names, filing_officer: officer } : names;
	};

	const updateDraft = (
		match: ReviewMatch,
		field: keyof ResolveDraft,
		value: string,
	) =>
		setDrafts((prev) => ({
			...prev,
			[match.match_id]: { ...draftFor(match), [field]: value },
		}));

	const dropDraft = (matchId: string) =>
		setDrafts(({ [matchId]: _dropped, ...others }) => others);

	const handleResolve = async (match: ReviewMatch) => {
		const draft = draftFor(match);
		if (draft.disposition === "") return;
		try {
			setError(null);
			const updated = await apiClient.resolveReviewMatch(
				match.match_id,
				draft.disposition,
				{
					...(draft.reviewer_id ? { reviewer_id: draft.reviewer_id } : {}),
					...(draft.review_notes ? { review_notes: draft.review_notes } : {}),
				},
			);
			setMatches((prev) =>
				prev.map((m) => (m.match_id === updated.match_id ? updated : m)),
			);
			dropDraft(updated.match_id);
			setWorklist((prev) => ({
				...prev,
				decided: new Set(prev.decided).add(updated.match_id),
			}));
			if (openHistoryId === updated.match_id) loadHistory(updated.match_id);
		} catch (err) {
			setError(errorMessage(err, t("status.resolveFailed")));
		}
	};

	const loadHistory = useCallback(
		async (matchId: string) => {
			setHistory((prev) => ({
				...prev,
				[matchId]: { loading: true, error: null, events: [] },
			}));
			try {
				const events = await apiClient.getMatchEvents(matchId);
				setHistory((prev) => ({
					...prev,
					[matchId]: { loading: false, error: null, events },
				}));
			} catch (err) {
				setHistory((prev) => ({
					...prev,
					[matchId]: {
						loading: false,
						error: errorMessage(err, t("status.historyFailed")),
						events: [],
					},
				}));
			}
		},
		[t],
	);

	const toggleHistory = (matchId: string) => {
		if (openHistoryId === matchId) {
			setOpenHistoryId(null);
			return;
		}
		setOpenHistoryId(matchId);
		loadHistory(matchId);
	};

	const handleCreateSar = async (payload: CreateSarPayload) => {
		try {
			setError(null);
			const created = await apiClient.createSar(payload);
			setSars((prev) => [
				created,
				...prev.filter((s) => s.sar_id !== created.sar_id),
			]);
		} catch (err) {
			setError(errorMessage(err, t("status.sarFailed")));
		}
	};

	const handleFinalizeSar = async (sarId: string) => {
		try {
			const updated = await apiClient.updateSar(sarId, { status: "FILED" });
			setSars((prev) => prev.map((s) => (s.sar_id === sarId ? updated : s)));
		} catch (err) {
			setError(errorMessage(err, t("status.sarFailed")));
		}
	};

	const handleExportSar = async (sar: SarRecord) => {
		if (typeof apiClient.updateSar !== "function") return;
		try {
			const updated = await apiClient.updateSar(sar.sar_id, {
				status: "EXPORTED",
			});
			setSars((prev) =>
				prev.map((s) => (s.sar_id === sar.sar_id ? updated : s)),
			);
		} catch {
			// Keep export non-blocking
		}
	};

	const searchedFor = useMemo(
		() =>
			new Map(
				book.customers.map((customer) => [
					customer.customer_id,
					searchedIds(customer.screened_list_version),
				]),
			),
		[book],
	);

	const { filter, decided } = worklist;
	const count = (queue: ReviewFilter) =>
		matches.filter((match) => belongsTo(match, queue)).length;
	const rows = matches.filter(
		(match) => belongsTo(match, filter) || decided.has(match.match_id),
	);
	// A check can take matches away while somebody is on the last page.
	const lastPage = Math.max(0, Math.ceil(rows.length / ROWS_PER_PAGE) - 1);
	const page = Math.min(worklist.page, lastPage);
	const first = page * ROWS_PER_PAGE;
	const boardHeading = t("board.heading", { total: rows.length });
	const isShown = (tab: QueueTabId) =>
		tab === "SARS"
			? panel === "SARS"
			: panel === "CASES" && isSameQueue(QUEUES[tab], filter);
	const lastCheck = useMemo(
		() =>
			checkedLists(
				book.customers.find(
					({ customer_id }) => customer_id === sarModalMatch?.customer_id,
				) ?? NO_CHECK_ON_RECORD,
				book.catalog,
				t,
			),
		[book, sarModalMatch, t],
	);

	const counts = {
		actionRequired: count(QUEUES.NEEDS_REVIEW),
		strong: count(QUEUES.STRONG),
		confirmed: count(QUEUES.CONFIRMED),
	};
	const queueTabs: { id: QueueTabId; label: string; count?: number }[] = [
		{ id: "ALL", label: t("queues.all"), count: matches.length },
		{
			id: "NEEDS_REVIEW",
			label: t("queues.needsReview"),
			count: counts.actionRequired,
		},
		{ id: "STRONG", label: t("queues.strongHits"), count: counts.strong },
		{ id: "CHANGED", label: t("queues.changed") },
		{
			id: "CONFIRMED",
			label: t("queues.confirmed"),
			count: counts.confirmed,
		},
		{ id: "CLEARED", label: t("queues.cleared") },
		{ id: "SARS", label: t("queues.sarFilings"), count: sars.length },
	];

	return (
		<div>
			<header className="review-header">
				<div>
					<h1>{t("header.title")}</h1>
					<p className="text-muted">{t("header.subtitle")}</p>
				</div>
			</header>

			<DueCheck due={dueCustomers(book)} />
			<ShortChecksNote book={book} />

			<section className="review-kpi-strip" aria-label={t("kpis.ariaLabel")}>
				<div className="review-kpi-card">
					<span className="review-kpi-label">{t("kpis.actionRequired")}</span>
					<strong className="review-kpi-value">{counts.actionRequired}</strong>
				</div>
				<div className="review-kpi-card review-kpi-card--danger">
					<span className="review-kpi-label">{t("kpis.strongHits")}</span>
					<strong className="review-kpi-value">{counts.strong}</strong>
				</div>
				<div className="review-kpi-card">
					<span className="review-kpi-label">{t("kpis.confirmedMatches")}</span>
					<strong className="review-kpi-value">{counts.confirmed}</strong>
				</div>
				<div className="review-kpi-card">
					<span className="review-kpi-label">{t("kpis.sarsFiled")}</span>
					<strong className="review-kpi-value">{sars.length}</strong>
				</div>
			</section>

			<div
				className="review-queue-tabs"
				role="tablist"
				aria-label={t("queues.ariaLabel")}
			>
				{queueTabs.map((tab) => {
					const selected = isShown(tab.id);
					return (
						<button
							key={tab.id}
							type="button"
							role="tab"
							aria-selected={selected}
							className={`review-queue-tab${selected ? " review-queue-tab--active" : ""}`}
							onClick={() =>
								tab.id === "SARS" ? setPanel("SARS") : show(QUEUES[tab.id])
							}
						>
							<span>{tab.label}</span>
							{tab.count !== undefined && (
								<span className="review-queue-tab__count">{tab.count}</span>
							)}
						</button>
					);
				})}
			</div>

			{error && (
				<div className="alert alert-error">{t("status.error", { error })}</div>
			)}

			<div className="form-group form-grid mb-md">
				<div>
					<label htmlFor="tier-filter" className="form-label">
						{t("filters.tier.label")}
					</label>
					<select
						id="tier-filter"
						value={filter.tier}
						onChange={(e) =>
							show({ ...filter, tier: e.target.value as MatchTier | "" })
						}
						className="form-select"
					>
						<option value="">{t("filters.tier.all")}</option>
						{TIER_FILTERS.map((tierValue) => (
							<option key={tierValue} value={tierValue}>
								{tierLabel(tierValue, t)}
							</option>
						))}
					</select>
				</div>
				<div>
					<label htmlFor="status-filter" className="form-label">
						{t("filters.status.label")}
					</label>
					<select
						id="status-filter"
						value={filter.status}
						onChange={(e) =>
							show({
								...filter,
								status: e.target.value as ReviewResolutionStatus | "",
							})
						}
						className="form-select"
					>
						<option value="">{t("filters.status.all")}</option>
						{STATUS_FILTERS.map((s) => (
							<option key={s} value={s}>
								{resolutionLabel(s, t)}
							</option>
						))}
					</select>
				</div>
				<div>
					<label htmlFor="view-filter" className="form-label">
						{t("filters.view.label")}
					</label>
					<select
						id="view-filter"
						value={filter.view}
						onChange={(e) =>
							show({ ...filter, view: e.target.value as QueueView })
						}
						className="form-select"
					>
						{VIEW_OPTIONS.map((opt) => (
							<option key={opt.value} value={opt.value}>
								{t(opt.labelKey)}
							</option>
						))}
					</select>
				</div>
			</div>

			{panel === "SARS" ? (
				<SarRegistryPanel
					sars={sars}
					onFinalizeDraft={handleFinalizeSar}
					onExportSar={handleExportSar}
				/>
			) : (
				<>
					<h2 ref={heading} tabIndex={-1}>
						{boardHeading}
					</h2>

					{loading ? (
						<p>{t("board.loading")}</p>
					) : rows.length === 0 ? (
						<p>{t("board.empty")}</p>
					) : (
						<section className="table-scroll" aria-label={boardHeading}>
							<table className="table">
								<thead>
									<tr>
										<th scope="col">{t("board.columns.tier")}</th>
										<th scope="col">{t("board.columns.customer")}</th>
										<th scope="col">{t("board.columns.matchedEntity")}</th>
										<th scope="col">{t("board.columns.source")}</th>
										<th scope="col">{t("board.columns.score")}</th>
										<th scope="col">{t("board.columns.status")}</th>
										<th scope="col">{t("board.columns.reviewerNotes")}</th>
										<th scope="col" className="table-cell-right">
											{t("board.columns.resolve")}
										</th>
										<th scope="col" className="table-cell-right">
											{t("board.columns.history")}
										</th>
									</tr>
								</thead>
								<tbody>
									{rows.slice(first, first + ROWS_PER_PAGE).map((match) => (
										<MatchRow
											key={match.match_id}
											match={match}
											searched={
												searchedFor.get(match.customer_id ?? "") ?? null
											}
											draft={draftFor(match)}
											filedSar={reportAbout(sars, match)}
											onChange={(field, value) =>
												updateDraft(match, field, value)
											}
											onResolve={() => handleResolve(match)}
											onCancel={() => dropDraft(match.match_id)}
											onOpenSarModal={(m) => setSarModalMatch(m)}
											historyOpen={openHistoryId === match.match_id}
											history={history[match.match_id]}
											onToggleHistory={() => toggleHistory(match.match_id)}
										/>
									))}
								</tbody>
							</table>
						</section>
					)}
					<Pager
						page={page}
						perPage={ROWS_PER_PAGE}
						total={rows.length}
						onTurn={turnTo}
					/>
				</>
			)}

			{sarModalMatch && (
				<SarFilingModal
					match={sarModalMatch}
					lastCheck={lastCheck}
					lastSender={senderFor(sarModalMatch)}
					onClose={() => setSarModalMatch(null)}
					onSubmit={handleCreateSar}
				/>
			)}
		</div>
	);
}

/**
 * The live smoke's failed-request watch: which same-origin requests failed,
 * which of those the smoke may excuse (see failedRequests.ts), and which
 * cross-origin requests failed (always a problem). Kept apart from liveSmoke.ts
 * and typed against a small slice of a Playwright Page, so a Vitest guard can
 * drive it with exact event orders a real page cannot be forced into
 * (src/__tests__/liveSmokeOverlap.guard.test.ts).
 */

import type { Page, Request } from "@playwright/test";
import {
	excuseEvidence,
	type FailedRequestFacts,
	isExcusedFailedRequest,
	parseContentLength,
	RequestLedger,
} from "./failedRequests";

/** The part of a Playwright Page the watch listens to. */
export type WatchedPage = Pick<Page, "on" | "url" | "mainFrame">;

/** Where classified failures go. */
export interface RequestOutcomes {
	readonly problems: string[];
	/** Failed requests the smoke excused, each with the proof it relied on. */
	readonly excused: string[];
}

/** The encoded body size Playwright received, or `null` when it cannot say. */
async function receivedBodyBytes(request: Request): Promise<number | null> {
	const sizes = await request.sizes().catch(() => null);
	return sizes?.responseBodySize ?? null;
}

/** Read what Playwright knows about a failed request. Both `manifestFollowed`
 * and `abandonedByNavigation` are read at SETTLE time, once every event this
 * watch will see has been delivered: a failed event can arrive BEFORE the
 * navigation request that abandoned it, so a snapshot taken at `requestfailed`
 * is order-fragile (see failedRequests.ts). */
async function failedRequestFacts(
	request: Request,
	finished: ReadonlySet<Request>,
	ledger: RequestLedger<Request>,
): Promise<FailedRequestFacts> {
	const response = await request.response().catch(() => null);
	return {
		url: request.url(),
		errorText: request.failure()?.errorText ?? "unknown",
		status: response?.status() ?? null,
		finished: finished.has(request),
		receivedBodyBytes:
			response === null ? null : await receivedBodyBytes(request),
		contentLength: parseContentLength(response?.headers()["content-length"]),
		contentEncoding: response?.headers()["content-encoding"] ?? null,
		abandonedByNavigation: ledger.abandoned(request),
		manifestFollowed: ledger.manifestFollowed(request),
	};
}

/** Add each failed request to `problems` unless it is excused by the smoke's
 * own navigation or the pointer proof (see failedRequests.ts), which goes to
 * `excused` with its proof. */
async function recordFailedRequests(
	failed: ReadonlyArray<Request>,
	finished: ReadonlySet<Request>,
	ledger: RequestLedger<Request>,
	out: RequestOutcomes,
): Promise<void> {
	for (const request of failed) {
		const facts = await failedRequestFacts(request, finished, ledger);
		const line = `${request.url()} (${facts.errorText})`;
		if (isExcusedFailedRequest(facts)) {
			out.excused.push(`${line}: ${excuseEvidence(facts)}`);
		} else {
			out.problems.push(`requestfailed: ${line}`);
		}
	}
}

function isMainFrameNavigation(page: WatchedPage, request: Request): boolean {
	return request.isNavigationRequest() && request.frame() === page.mainFrame();
}

/** Compare origin, not a URL prefix: `https://aml-filter.com.evil.test/...`
 * starts with the page origin but is cross-origin and must never be excused. */
function isSameOrigin(page: WatchedPage, request: Request): boolean {
	try {
		const pageUrl = page.url() || request.url();
		return new URL(request.url()).origin === new URL(pageUrl).origin;
	} catch {
		return false;
	}
}

/** Every request the page starts, in order (see RequestLedger). */
function trackRequests(page: WatchedPage): RequestLedger<Request> {
	const ledger = new RequestLedger<Request>();
	page.on("request", (request) => {
		ledger.note(request, request.url(), isMainFrameNavigation(page, request));
	});
	return ledger;
}

/** Watch the page's failed requests for its lifetime. Returns the settle
 * function: it classifies every same-origin failure seen so far into `out`;
 * a cross-origin failure is never an app asset, so it is reported at once. */
export function watchFailedRequests(
	page: WatchedPage,
	out: RequestOutcomes,
): () => Promise<void> {
	const ledger = trackRequests(page);
	const failed: Request[] = [];
	const finished = new Set<Request>();
	page.on("requestfinished", (request) => finished.add(request));
	page.on("requestfailed", (request) => {
		if (!isSameOrigin(page, request)) {
			const errorText = request.failure()?.errorText ?? "unknown";
			out.problems.push(`requestfailed: ${request.url()} (${errorText})`);
			return;
		}
		failed.push(request);
	});
	return async () => {
		const settling = failed.splice(0);
		await recordFailedRequests(settling, finished, ledger, out);
	};
}

// LocalOnboardingService — the browser port of backend customers/service.py
// OnboardingService, re-shaped for the two-store architecture (D4): the
// customer row goes to SQLite via the store; the screen runs on the existing
// signed-bundle engine; tiered matches are persisted back to SQLite.

import {
	compositeVersion,
	type ScreenQuery,
	type ScreenResponse,
} from "@amlfilter/browser";
import { loadScreeningConfig, resolveThreshold } from "./screening_config";
import { canonicalProfile, tierMatch } from "./tier_match";
import type {
	CustomerRow,
	IdDocument,
	ReviewRow,
	WorkstationStore,
} from "./types";

/** Score floor for onboarding screens (customers/service.py:31). */
// The literal fallback default — used only when no screening config is set.
// Deliberately below the POSSIBLE tier boundary: onboarding records WEAK-tier matches too.
export const ONBOARDING_THRESHOLD = 0.65;

/** The screen surface the service needs — ScreeningEngine satisfies it. */
export interface NameScreener {
	screen(query: ScreenQuery): Promise<ScreenResponse>;
}

/**
 * Record which lists a finished screen went through, and how many matches it left
 * out. Call only AFTER its matches are stored, so any failure on the way leaves the
 * customer unproven. A screen that searched no list proves nothing, so it never
 * replaces an earlier check.
 */
export async function recordProof(
	store: WorkstationStore,
	customer: CustomerRow,
	{ lists_searched, left_out }: ScreenResponse,
): Promise<CustomerRow> {
	const stamp = compositeVersion(lists_searched);
	return stamp === "" && customer.screened_list_version !== null
		? customer
		: store.markScreened(customer.customer_id, stamp, left_out);
}

export interface OnboardRequest {
	readonly customer_reference: string;
	readonly name: string;
	readonly onboarded_by?: string;
	readonly country?: string | null;
	/** ISO date string (YYYY-MM-DD), or null/absent when not supplied. */
	readonly dob?: string | null;
	readonly id_documents?: ReadonlyArray<IdDocument>;
}

export interface OnboardResult {
	/** As stored after the screen, so it names the lists that were searched. */
	readonly customer: CustomerRow;
	readonly matches: ReadonlyArray<ReviewRow>;
}

export class LocalOnboardingService {
	readonly #store: WorkstationStore;
	readonly #screener: NameScreener;

	public constructor(store: WorkstationStore, screener: NameScreener) {
		this.#store = store;
		this.#screener = screener;
	}

	/** Create the customer (dup-rejected), screen the name, tier + persist. */
	public async onboard(request: OnboardRequest): Promise<OnboardResult> {
		// Duplicate check happens BEFORE any screening work — the same
		// fail-closed ordering as customers/service.py:59.
		const created = await this.#store.createCustomer({
			customer_reference: request.customer_reference,
			name: request.name,
			country: request.country ?? null,
			dob: request.dob ?? null,
			onboarded_by: request.onboarded_by ?? "local",
			id_documents: request.id_documents ?? [],
		});
		const country = request.country ?? null;
		const dob = request.dob ?? null;
		// The configured sensitivity drives BOTH the screen floor and the tier
		// floor so screening and tiering stay consistent; default = balanced
		// (0.65), preserving the legacy ONBOARDING_THRESHOLD exactly.
		const config = await loadScreeningConfig(this.#store);
		const threshold = resolveThreshold(config.sensitivity, config.overrides);
		const response = await this.#screener.screen({
			name: request.name,
			country,
			dob,
			threshold,
		});
		const profile = canonicalProfile(request.name, country);
		const tiered = response.matches.map((match) =>
			tierMatch(match, profile, threshold),
		);
		const matches =
			tiered.length === 0
				? []
				: await this.#store.recordMatches(created.customer_id, tiered);
		const customer = await recordProof(this.#store, created, response);
		return { customer, matches };
	}
}

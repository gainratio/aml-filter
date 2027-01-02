// LocalOnboardingService — the browser port of backend customers/service.py
// OnboardingService, re-shaped for the two-store architecture (D4): the
// customer row goes to SQLite via the store, then gets its first check.

import { checkCustomer, type NameScreener } from "./check";
import { NotFoundError } from "./errors";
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

export interface OnboardRequest {
	readonly customer_reference: string;
	readonly name: string;
	readonly onboarded_by?: string;
	readonly country?: string | null;
	/** ISO date string (YYYY-MM-DD), or null/absent when not supplied. */
	readonly dob?: string | null;
	readonly id_documents?: ReadonlyArray<IdDocument>;
}

/** What is on record after the first check, whoever else worked on the customer. */
export interface OnboardResult {
	/** Names the lists that were searched. */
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

	/** Create the customer (dup-rejected) and check the name. */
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
		const outcome = await checkCustomer(this.#store, this.#screener, created);
		if (outcome === null) {
			throw new NotFoundError(`customer ${created.customer_id} not found`);
		}
		return { customer: outcome.customer, matches: outcome.matches };
	}
}

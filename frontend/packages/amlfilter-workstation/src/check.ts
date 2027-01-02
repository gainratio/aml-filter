// One check of one customer: search the lists for the name, then store what was
// found. Onboarding and every later check go through here, so they can never
// differ in how strict they are or in what they keep.

import {
	compositeVersion,
	type ScreenQuery,
	type ScreenResponse,
} from "@amlfilter/browser";
import {
	parseScreeningSettings,
	readScreeningSettings,
	resolveThreshold,
} from "./screening_config";
import { canonicalProfile, tierMatch } from "./tier_match";
import {
	type CheckOutcome,
	type CustomerRow,
	NO_LIMIT,
	type WorkstationStore,
} from "./types";

/** The screen surface a check needs — ScreeningEngine satisfies it. */
export interface NameScreener {
	screen(query: ScreenQuery): Promise<ScreenResponse>;
}

/**
 * Check `customer` against the loaded lists. The search takes a while, and people
 * go on working meanwhile, so the store gets the customer and the strictness this
 * check went by and keeps the result only if they are still the same.
 */
export async function checkCustomer(
	store: WorkstationStore,
	screener: NameScreener,
	customer: CustomerRow,
): Promise<CheckOutcome | null> {
	const settings = await readScreeningSettings(store);
	const { sensitivity, overrides } = parseScreeningSettings(settings);
	// One threshold for the search and for the tiers, so they stay consistent.
	const threshold = resolveThreshold(sensitivity, overrides);
	const { name, country, dob } = customer;
	const { matches, left_out, lists_searched } = await screener.screen({
		name,
		country,
		dob,
		threshold,
		decided: await decidedEntities(store, customer.customer_id),
	});
	const profile = canonicalProfile(name, country);
	return store.storeCheck({
		customer,
		settings,
		matches: matches.map((match) => tierMatch(match, profile, threshold)),
		leftOut: left_out,
		searchedLists: Object.keys(lists_searched),
		listVersion: compositeVersion(lists_searched),
	});
}

/** The listed people somebody already decided about for this customer. They take up
 * no room among the matches a check can hand over. */
async function decidedEntities(
	store: WorkstationStore,
	customerId: string,
): Promise<string[]> {
	const rows = await store.listReviewMatches({ customerId, limit: NO_LIMIT });
	return rows
		.filter((row) => row.resolution_status !== "PENDING")
		.map((row) => row.ofac_entity_id);
}

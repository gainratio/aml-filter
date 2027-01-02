import type { CustomerResponse } from "../lib/api";

/** A stored customer, made up, with the fields that a test cares about. */
export function importedCustomer(
	overrides: Partial<CustomerResponse> = {},
): CustomerResponse {
	return {
		customer_id: "cust-1",
		tenant_id: "local",
		customer_reference: "REF-001",
		name: "Ada Lovelace",
		onboarded_by: "alice",
		country: "GB",
		dob: "1815-12-10",
		onboarding_status: "ACTIVE",
		kyc_risk_rating: "LOW",
		id_documents: [],
		screening_entity_id: null,
		screened_at: null,
		screened_list_version: null,
		matches_left_out: 0,
		created_at: "2026-07-19T10:00:00Z",
		updated_at: "2026-07-19T10:00:00Z",
		...overrides,
	};
}

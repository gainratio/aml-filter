import type { SettingsStore } from "@amlfilter/workstation";
import { describe, expect, it } from "vitest";
import type { CreateSarPayload, SarRecord } from "./api";
import { buildSarDossierJson, createSarRecord } from "./sarRegistry";

// The dossier is a file someone hands to an auditor or a regulator, so it must
// say what the last check of the customer covered. Read back from the JSON.

const PAYLOAD: CreateSarPayload = {
	match_id: "m-1",
	customer_reference: "REF-001",
	subject_name: "Boris Vymyshlyenny",
	sanctioned_name: "Boris Vymyshlyenny",
	source_list: "OFAC_SDN",
	match_score: 0.9,
	activity_category: "SANCTIONS_HIT",
	institution_name: "Example Shop Ltd",
	filing_officer: "Avery Analyst",
	contact_email: "avery@example.test",
	narrative: "Made-up narrative for a test, long enough to be accepted.",
	last_check: {
		screened_at: "2027-01-01T10:00:00.000Z",
		lists_searched: "US (1 January 2027)",
		lists_not_searched: "UN, EU and UK",
	},
};

function memoryStore(): SettingsStore {
	const settings = new Map<string, string>();
	return {
		getSetting: async (key) => settings.get(key) ?? null,
		setSetting: async (key, value) => {
			settings.set(key, value);
		},
	};
}

describe("the report file", () => {
	it("names the lists that were searched, with their dates, and those that were not", async () => {
		const sar = await createSarRecord(memoryStore(), PAYLOAD);
		expect(JSON.parse(buildSarDossierJson(sar))).toMatchObject({
			last_check: {
				screened_at: "2027-01-01T10:00:00.000Z",
				lists_searched: "US (1 January 2027)",
				lists_not_searched: "UN, EU and UK",
			},
		});
	});

	it("says so when a report was saved before that was recorded", async () => {
		const sar = await createSarRecord(memoryStore(), PAYLOAD);
		const { last_check: _, ...savedEarlier } = sar;
		expect(
			JSON.parse(buildSarDossierJson(savedEarlier as SarRecord)),
		).toMatchObject({
			last_check: {
				screened_at: "",
				lists_searched: "not known",
				lists_not_searched: "not known",
			},
		});
	});
});

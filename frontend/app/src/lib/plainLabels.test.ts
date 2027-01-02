import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";
import {
	actorLabel,
	countryName,
	kycRiskLabel,
	listName,
	matchEventLabel,
	onboardingLabel,
	reasonLabel,
	resolutionLabel,
	riskLabel,
	scoreLabel,
	tierLabel,
} from "./plainLabels";

// The stored codes stay the data contract (DB rows, CSV/JSON exports, receipts);
// these helpers are the ONLY place a code becomes words a visitor reads. The
// literals below are pinned on purpose: they are what the screen promises.
const t = i18n.getFixedT("en", "common");

describe("listName — the four signed lists by plain name", () => {
	it.each([
		["OFAC_SDN", "US OFAC"],
		["EU_CONSOLIDATED", "EU"],
		["UN_CONSOLIDATED", "UN"],
		["UK_OFSI", "UK Sanctions List"],
	])("%s reads as %s", (id, label) => {
		expect(listName(id, t)).toBe(label);
	});

	it("falls back to the signed catalog title for a list it does not know", () => {
		expect(listName("CH_SECO", t, "Swiss SECO")).toBe("Swiss SECO");
	});

	it("falls back to the id only when there is no title either", () => {
		expect(listName("CH_SECO", t)).toBe("CH_SECO");
	});
});

describe("scoreLabel — one way to show a score", () => {
	it.each([
		[0.952, "95%"],
		[0.6919, "69%"],
		[0, "0%"],
		[1, "100%"],
	])("%f reads as %s", (score, label) => {
		expect(scoreLabel(score)).toBe(label);
	});
});

describe("countryName — one spelling for a country", () => {
	it.each([
		["RU", "Russia"],
		["IR", "Iran"],
		// The UK and UN lists write the name out already.
		["Congo (Democratic Republic)", "Congo (Democratic Republic)"],
		// The EU list's own code for a country it doesn't know.
		["00", "Not known"],
		["XX", "XX"],
	])("%s reads as %s", (code, name) => {
		expect(countryName(code, t)).toBe(name);
	});
});

describe("review codes read as plain words", () => {
	it.each([
		["PENDING", "Needs review"],
		["TRUE_POSITIVE", "Confirmed match"],
		["FALSE_POSITIVE", "Not a match"],
		["RESOLVED", "Closed"],
	])("status %s reads as %s", (code, label) => {
		expect(resolutionLabel(code, t)).toBe(label);
	});

	it.each([
		["STRONG", "Strong"],
		["POSSIBLE", "Possible"],
		["WEAK", "Weak"],
	])("tier %s reads as %s", (code, label) => {
		expect(tierLabel(code, t)).toBe(label);
	});

	it.each([
		["DETECTED", "Match found"],
		["DISPOSITIONED", "Decision recorded"],
		["REOPENED", "Reopened"],
		["CHANGED", "Details changed"],
		["SUPPRESSED", "No longer matched"],
	])("event %s reads as %s", (code, label) => {
		expect(matchEventLabel(code, t)).toBe(label);
	});

	it("never shows an unknown status as a blank", () => {
		expect(resolutionLabel("ESCALATED", t)).toBe("ESCALATED");
	});
});

describe("score reasons read as plain words", () => {
	it.each([
		["name_vector", "Likeness to the main name"],
		["name_sequence", "Spelling of the closest name"],
		["alias_match", "Other name that matched"],
		["dob_match", "Date of birth"],
		["country_match", "Country"],
		["entity_type_match", "Person or organisation"],
	])("%s reads as %s", (signal, label) => {
		expect(reasonLabel(signal, t)).toBe(label);
	});

	it("names the risk category in words", () => {
		expect(riskLabel("SANCTION", t)).toBe("Sanctioned");
	});
});

describe("customer codes read as words, never as raw enums", () => {
	it.each([
		["DRAFT", "Draft"],
		["PENDING_REVIEW", "Awaiting approval"],
		["ACTIVE", "Approved"],
		["REJECTED", "Rejected"],
	])("onboarding %s reads as %s", (code, label) => {
		expect(onboardingLabel(code, t)).toBe(label);
	});

	it.each([
		["LOW", "Low"],
		["MEDIUM", "Medium"],
		["HIGH", "High"],
	])("KYC risk %s reads as %s", (code, label) => {
		expect(kycRiskLabel(code, t)).toBe(label);
	});

	it("an unrated customer reads as Not rated", () => {
		expect(kycRiskLabel(null, t)).toBe("Not rated");
	});

	it("an unknown onboarding code stays printable", () => {
		expect(onboardingLabel("ESCALATED", t)).toBe("ESCALATED");
	});

	it("the workstation's internal actor id never reaches the screen", () => {
		expect(actorLabel("local", t)).toBe("No name given");
		expect(actorLabel("", t)).toBe("No name given");
	});

	it("a real analyst name is shown as typed", () => {
		expect(actorLabel("Priya Analyst", t)).toBe("Priya Analyst");
	});
});

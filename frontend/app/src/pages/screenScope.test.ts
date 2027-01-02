import { describe, expect, it, vi } from "vitest";
import { isMobileBrowser } from "../lib/memoryPolicy";
import { openingSelection } from "./screenScope";

const IPHONE =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari";
const MAC_CHROME =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36";

describe("isMobileBrowser", () => {
	it.each([
		["iPhone Safari", { userAgent: IPHONE }],
		["Android Chrome", { userAgent: ANDROID }],
		[
			"iPad in desktop mode",
			{
				userAgent:
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15",
				maxTouchPoints: 5,
			},
		],
	])("treats %s as mobile", (_name, signals) => {
		expect(isMobileBrowser(signals)).toBe(true);
	});

	it("treats a desktop browser as desktop, whatever deviceMemory says", () => {
		// Chrome caps navigator.deviceMemory at 8, so memory is no desktop signal.
		expect(isMobileBrowser({ userAgent: MAC_CHROME, deviceMemory: 8 })).toBe(
			false,
		);
		expect(isMobileBrowser({ userAgent: MAC_CHROME })).toBe(false);
	});
});

describe("the lists the search starts with", () => {
	const onPhone = (chosen: ReadonlyArray<string> | null) =>
		openingSelection(() => Promise.resolve(chosen), { userAgent: IPHONE });

	it("on a computer, every list, whatever was chosen for the customers", async () => {
		const readChoice = vi.fn().mockResolvedValue(["EU_CONSOLIDATED"]);
		// No enabledLists = every list in the signed catalog.
		expect(
			await openingSelection(readChoice, { userAgent: MAC_CHROME }),
		).toEqual({ residency: "eager" });
		expect(readChoice).not.toHaveBeenCalled();
	});

	it("on a phone, US OFAC only (all four eagerly ran iOS Safari out of memory, PR #71)", async () => {
		const usOnly = { enabledLists: ["OFAC_SDN"], residency: "eager" };
		expect(await onPhone(null)).toEqual(usOnly);
		// Somebody who switched every list off still gets a search.
		expect(await onPhone([])).toEqual(usOnly);
	});

	it("on a phone with lists chosen, those: one whole, more by turns", async () => {
		expect(await onPhone(["EU_CONSOLIDATED"])).toEqual({
			enabledLists: ["EU_CONSOLIDATED"],
			residency: "eager",
		});
		expect(await onPhone(["OFAC_SDN", "UK_OFSI"])).toEqual({
			enabledLists: ["OFAC_SDN", "UK_OFSI"],
			residency: "streaming",
		});
	});
});

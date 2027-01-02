import { afterEach, describe, expect, it, vi } from "vitest";
import { dayText, listAge, todayHere } from "./listAge";

// A fixed "now" so every boundary is exact and nothing depends on the wall clock.
const NOW = new Date("2026-08-01T12:00:00Z");

/** An ISO instant `ms` milliseconds before NOW. */
function ago(ms: number): string {
	return new Date(NOW.getTime() - ms).toISOString();
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("listAge — unit selection at the boundaries", () => {
	it("reports seconds under a minute", () => {
		expect(listAge(ago(12 * SECOND), NOW)).toMatchObject({
			value: 12,
			unit: "second",
		});
	});

	it("reports 'now' for an instant fetched this second", () => {
		expect(listAge(ago(0), NOW)?.phrase).toBe("now");
	});

	it("flips to minutes at exactly 60 seconds", () => {
		expect(listAge(ago(59 * SECOND), NOW)?.unit).toBe("second");
		expect(listAge(ago(MINUTE), NOW)).toMatchObject({
			value: 1,
			unit: "minute",
		});
	});

	it("flips to hours at exactly 60 minutes", () => {
		expect(listAge(ago(59 * MINUTE), NOW)?.unit).toBe("minute");
		expect(listAge(ago(HOUR), NOW)).toMatchObject({ value: 1, unit: "hour" });
	});

	it("flips to days at exactly 24 hours", () => {
		expect(listAge(ago(23 * HOUR), NOW)?.unit).toBe("hour");
		expect(listAge(ago(DAY), NOW)).toMatchObject({ value: 1, unit: "day" });
	});

	it("truncates rather than rounds (a 3-day-23-hour list is 3 days old)", () => {
		expect(listAge(ago(3 * DAY + 23 * HOUR), NOW)).toMatchObject({
			value: 3,
			unit: "day",
		});
	});
});

describe("listAge — human phrasing", () => {
	it("phrases hours as '4 hours ago'", () => {
		expect(listAge(ago(4 * HOUR), NOW)?.phrase).toBe("4 hours ago");
	});

	it("phrases a bare duration for the 'not updated for X' sentence", () => {
		expect(listAge(ago(3 * DAY), NOW)?.duration).toBe("3 days");
	});

	it("phrases a single day as a bare '1 day' duration", () => {
		expect(listAge(ago(DAY), NOW)?.duration).toBe("1 day");
	});

	it("phrases minutes as '5 minutes ago'", () => {
		expect(listAge(ago(5 * MINUTE), NOW)?.phrase).toBe("5 minutes ago");
	});
});

// A list whose age cannot be established must render as UNKNOWN, never as fresh.
// The engine's fail-closed guard should make these unreachable from a verified
// bundle; this is the second line of the same defence, at the render boundary.
describe("listAge — unusable input yields null, never a fabricated age", () => {
	it("returns null for null", () => {
		expect(listAge(null, NOW)).toBeNull();
	});

	it("returns null for undefined", () => {
		expect(listAge(undefined, NOW)).toBeNull();
	});

	it("returns null for an empty string", () => {
		expect(listAge("", NOW)).toBeNull();
	});

	it("returns null for an unparseable string", () => {
		expect(listAge("last Tuesday", NOW)).toBeNull();
	});

	// REVERSED CONTRACT: this used to read as "fetched this second". A list from
	// the future means that the clock is wrong, and then any age is a guess.
	it("returns null for an instant that is still to come", () => {
		expect(listAge(ago(-1), NOW)).toBeNull();
		expect(listAge(ago(-DAY), NOW)).toBeNull();
	});

	it("returns null for a non-string", () => {
		expect(listAge(1_782_000_000_000 as unknown as string, NOW)).toBeNull();
	});
});

describe("the day on the reader's own clock", () => {
	afterEach(() => vi.unstubAllEnvs());

	it.each([
		["America/Los_Angeles", "1 January 2027"],
		["Asia/Tokyo", "2 January 2027"],
	])("names the day it was in %s", (zone, day) => {
		vi.stubEnv("TZ", zone);
		expect(dayText("2027-01-02T03:25:00Z")).toBe(day);
	});

	it.each([
		["America/Los_Angeles", "2027-01-01"],
		["Asia/Tokyo", "2027-01-02"],
	])("knows which day it is in %s", (zone, day) => {
		vi.stubEnv("TZ", zone);
		expect(todayHere(new Date("2027-01-02T03:25:00Z"))).toBe(day);
	});

	it("names no day for an instant that cannot be read", () => {
		expect(dayText("no date")).toBeNull();
		expect(dayText(Number.NaN)).toBeNull();
		expect(dayText(null)).toBeNull();
	});
});

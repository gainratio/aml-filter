import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	orderProvenBy,
	readDate,
	twoMeaningsOf,
	withFullYear,
} from "./calendarDate";

describe("reading a date somebody wrote in a spreadsheet", () => {
	it.each([
		"1980-03-04",
		"1980-3-4",
		"1980/03/04",
		"1980.03.04",
		"1980-03-04 00:00:00",
		"1980-03-04T00:00:00.000Z",
	])("%s starts with the year, so it needs no order", (text) => {
		expect(readDate(text, null)).toBe("1980-03-04");
	});

	it.each(["13/03/1980", "03/13/1980", "13.3.1980", "3-13-1980 0:00"])(
		"%s can only be 13 March, whatever the order of the column",
		(text) => {
			expect(readDate(text, null)).toBe("1980-03-13");
			expect(readDate(text, "dayFirst")).toBe("1980-03-13");
			expect(readDate(text, "monthFirst")).toBe("1980-03-13");
		},
	);

	it("04/03/1980 follows the order it is given and is never guessed without one", () => {
		expect(readDate("04/03/1980", "dayFirst")).toBe("1980-03-04");
		expect(readDate("04/03/1980", "monthFirst")).toBe("1980-04-03");
		expect(readDate("04/03/1980", null)).toBeNull();
	});

	it("04/04/1980 is the same day either way", () => {
		expect(readDate("04/04/1980", null)).toBe("1980-04-04");
	});

	it.each([
		"1980-02-30",
		"31/04/1980",
		"13/13/1980",
		"1980-03-04 or so",
		"tomorrow",
		"1980",
		"",
	])("%j is not a date", (text) => {
		expect(readDate(text, "dayFirst")).toBeNull();
	});
});

describe("the order a date was written in", () => {
	it("is proven by a date that fits only one order", () => {
		expect(orderProvenBy("13/03/1980")).toBe("dayFirst");
		expect(orderProvenBy("03/13/1980")).toBe("monthFirst");
	});

	it.each(["04/03/1980", "04/04/1980", "1980-03-04", "13/13/1980", "soon", ""])(
		"is not proven by %j",
		(text) => {
			expect(orderProvenBy(text)).toBeNull();
		},
	);
});

describe("a date that can be two different days", () => {
	it("is known with both of them", () => {
		expect(twoMeaningsOf("04/03/1980")).toEqual({
			text: "04/03/1980",
			dayFirst: "1980-03-04",
			monthFirst: "1980-04-03",
		});
	});

	it.each(["13/03/1980", "04/04/1980", "1980-03-04", "13/13/1980", "soon", ""])(
		"is not %j",
		(text) => {
			expect(twoMeaningsOf(text)).toBeNull();
		},
	);
});

describe("a birth date with a two-digit year", () => {
	const timeZone = process.env.TZ;
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2027-06-15T12:00:00Z"));
	});
	afterEach(() => {
		vi.useRealTimers();
		process.env.TZ = timeZone;
	});

	it.each([
		["4/3/80", "4/3/1980"],
		["1/2/40 0:00", "1/2/1940 0:00"],
		["13.03.05", "13.03.2005"],
		["4/3/27", "4/3/2027"],
		["25/12/27", "25/12/1927"],
		["12/25/27", "12/25/1927"],
		["29/02/80", "29/02/1980"],
	])("%s lies in the last hundred years: %s", (short, full) => {
		expect(withFullYear(short)).toBe(full);
	});

	it("stays as it is written when the calendar has no such day", () => {
		expect(withFullYear("31/02/80")).toBe("31/02/80");
		expect(withFullYear("29/02/79")).toBe("29/02/79");
	});

	it("can be today, by the calendar on the wall", () => {
		vi.setSystemTime(new Date("2027-06-15T22:00:00Z"));
		process.env.TZ = "Australia/Sydney";
		expect(withFullYear("16/6/27")).toBe("16/6/2027");
		process.env.TZ = "America/Los_Angeles";
		expect(withFullYear("16/6/27")).toBe("16/6/1927");
	});

	it("does not touch a date that has its full year", () => {
		expect(withFullYear("1980-03-04")).toBe("1980-03-04");
		expect(withFullYear("04/03/1980")).toBe("04/03/1980");
	});
});

describe("a date in words", () => {
	const timeZone = process.env.TZ;
	beforeEach(() => {
		// The time zone is read when the module loads, so each zone needs a fresh one.
		vi.resetModules();
	});
	afterEach(() => {
		process.env.TZ = timeZone;
	});

	it.each([
		"Asia/Kolkata",
		"Europe/Berlin",
		"Australia/Sydney",
		"America/Los_Angeles",
	])("is the same day in %s", async (zone) => {
		process.env.TZ = zone;
		const { dateInWords } = await import("./calendarDate");
		expect(dateInWords("1980-03-04")).toBe("4 March 1980");
	});
});

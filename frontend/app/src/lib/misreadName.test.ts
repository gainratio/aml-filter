import { describe, expect, it } from "vitest";
import {
	hasLostLetter,
	namesThatShowTheLetters,
	rereadName,
} from "./misreadName";

const ALL_BYTES = Uint8Array.from({ length: 256 }, (_, byte) => byte);

/** What a program shows that takes the UTF-8 bytes of a name for `encoding`. */
function misread(name: string, encoding: "latin1" | "windows-1252"): string {
	const letters =
		encoding === "latin1"
			? String.fromCharCode(...ALL_BYTES)
			: new TextDecoder(encoding).decode(ALL_BYTES);
	return Array.from(
		new TextEncoder().encode(name),
		(byte) => letters[byte],
	).join("");
}

describe("a name whose letters were read in the wrong alphabet", () => {
	it.each([
		"Iván Élanvoix",
		"Žofie Křížkovská",
		"Škoda",
		"Łucja Brzęczyk",
		"Čapek",
		"Đorđe Ružić",
		"Ömer Çağlayan",
		"Дмитрий Выдуманный",
		"ПОПОВ",
		"Сергiй Вигаданий",
		"Κώστας Φανταστικός",
		"قاسم الخيالي",
		"דוד בדיוני",
		"王虚构",
		"Trần Hư Cấu",
		"Zoë O’Imaginary",
	])("%s can be turned back exactly", (name) => {
		expect(rereadName(misread(name, "latin1"))).toBe(name);
		expect(rereadName(misread(name, "windows-1252"))).toBe(name);
	});

	it.each([
		"Tamsin Wexleyplume",
		"Iván Élanvoix",
		"Žofie Křížkovská",
		"JAN KRÍŽ",
		"MATÚŠ KRÍŽ",
		"ANDRÉ’S BAKERY",
		"CAFÉ\u00a0ROMA",
		"SEPPÄ\u00a0OY",
		"JOÃO GUIMARÃES",
		"ÅSE ÆRLIG",
		"DAVÍÐ GUÐMUNDSSON",
		"Дмитрий Выдуманный",
		"قاسم الخيالي",
		"王虚构",
	])("%s is written correctly and stays as it is", (name) => {
		expect(rereadName(name)).toBeNull();
	});

	it("is not turned back when part of it is missing", () => {
		expect(rereadName(misread("Niccolò", "latin1").slice(0, -1))).toBeNull();
	});
});

describe("a name that lost a letter on the way", () => {
	it.each([
		"Iv?n Élanvoix",
		"???????? ????",
		"Iv\uFFFDn",
		"Niccol\u00C3\u0083",
	])("%j", (name) => {
		expect(hasLostLetter(name)).toBe(true);
	});

	it("is not the same as a name with letters beyond A to Z", () => {
		expect(hasLostLetter("Žofie Křížkovská")).toBe(false);
	});
});

describe("the names that show whether the letters of a file were guessed right", () => {
	it("are those with the most different letters, so that a wrong guess stands out", () => {
		// A Turkish file read as a Western one: "Ö" and "ü" survive that, "ş" does not.
		const names = [
			"Tamsin Wexleyplume",
			"Ömer Uydurma",
			"Özge Uydurma",
			"Ömür Uydurma",
			"Ayþe Uydurmaoðlu",
		];
		expect(namesThatShowTheLetters(names)).toEqual([
			"Ömür Uydurma",
			"Ayþe Uydurmaoðlu",
		]);
	});

	it("are three at most", () => {
		const names = ["José", "Zoë", "Łucja", "Žofie", "Ömer"];
		expect(namesThatShowTheLetters(names)).toEqual(["José", "Zoë", "Łucja"]);
	});

	it("are none when every name is written with A to Z", () => {
		expect(namesThatShowTheLetters(["Tamsin Wexleyplume", ""])).toEqual([]);
	});
});

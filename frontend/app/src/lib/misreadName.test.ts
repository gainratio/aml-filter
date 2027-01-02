import { describe, expect, it } from "vitest";
import {
	hasLostLetter,
	hasOddWord,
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
		"الشيخ الخيالي",
		"الشيخ",
		"Lalə Uydurulmuş",
		"Məmmədov",
		"דוד בדיוני",
		"נחלה",
		"REȚEAUA INVENTATA",
		"ΕΠΙΝΟΗΜΕΝΟ ΚΟΜΜΑ",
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
		"NESTLÉ®",
		"CAFÉ™ PARIS",
		"PERÚ® FOODS",
		"CAFFÈ–BAR ROMA",
		"Дмитрий Выдуманный",
		"قاسم الخيالي",
		"王虚构",
	])("%s is written correctly and stays as it is", (name) => {
		expect(rereadName(name)).toBeNull();
	});

	it("is turned back all the way when it was misread twice", () => {
		const twice = misread(misread("Iván", "windows-1252"), "windows-1252");
		expect(rereadName(twice)).toBe("Iván");
	});

	it("is turned back when only one of its words was misread", () => {
		expect(rereadName("JosÃ© García")).toBe("José García");
	});

	it("is not turned back to a name that has a hole in it", () => {
		expect(rereadName(misread("Iv\uFFFDn", "windows-1252"))).toBeNull();
	});

	it("is not turned back when part of it is missing", () => {
		expect(rereadName(misread("Niccolò", "latin1").slice(0, -1))).toBeNull();
	});
});

describe("a name that lost a letter on the way", () => {
	it.each([
		"Iv?n Élanvoix",
		"?ucja Brz?czyk",
		"Zofia ?uk",
		"???????? ????",
		"?",
		"Iv\uFFFDn",
		"Ivï¿½n",
		"Niccol\u00C3\u0083",
	])("%j", (name) => {
		expect(hasLostLetter(name)).toBe(true);
	});

	it.each(["Žofie Křížkovská", "Guess? Inc.", "WHAT’S NEXT?", "Route 66?"])(
		"is not the same as %s",
		(name) => {
			expect(hasLostLetter(name)).toBe(false);
		},
	);
});

describe("a word that no language writes", () => {
	it.each([
		["TRANSPOL SPӣKA Z O.O.", "SPÓŁKA", "windows-1250"],
		["JAN KR\u034E", "KRÍŽ", "windows-1250"],
		["PETER L\u034AKA", "LÍŠKA", "windows-1250"],
		["R\u064EA", "RŮŽA", "windows-1250"],
		["ANDRɒS BAKERY", "ANDRÉ’S", "windows-1252"],
	])("%s gives away that %s was saved in %s", (seen) => {
		expect(hasOddWord(seen)).toBe(true);
	});

	it.each([
		"Žofie Křížkovská",
		"Jose\u0301 Garci\u0301a",
		"Дмитрий Выдуманный",
		"ООО «Вымысел» / Vymysel LLC",
		"王虚构 ABC株式会社",
		"قاسم الخيالي Ltd",
		"Məmməd Uydurulmuş",
		"Haɗeja Ƙirƙirarre",
		"Trần Hư Cấu",
	])("is not in %s", (name) => {
		expect(hasOddWord(name)).toBe(false);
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

	it("are the odd ones, if there are any", () => {
		const names = ["Žofie Křížkovská", "Сергій Вигаданий", "Cергiй Вигаданий"];
		expect(namesThatShowTheLetters(names)).toEqual(["Cергiй Вигаданий"]);
	});

	it("are three at most", () => {
		const names = ["José", "Zoë", "Łucja", "Žofie", "Ömer"];
		expect(namesThatShowTheLetters(names)).toEqual(["José", "Zoë", "Łucja"]);
	});

	it("are none when every name is written with A to Z", () => {
		expect(namesThatShowTheLetters(["Tamsin Wexleyplume", ""])).toEqual([]);
	});
});

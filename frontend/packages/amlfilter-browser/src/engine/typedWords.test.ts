import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { canonicalize } from "./normalize";
import { holdsEveryWordOf } from "./typedWords";

/** The frozen OFAC snapshot the recall study uses, one entity per line. */
const SNAPSHOT = join(
	dirname(fileURLToPath(import.meta.url)),
	"../../../amlfilter-publisher/fixtures/recall/ofac-sdn-corpus.jsonl.gz",
);

/** Listed names are spelled the way the engine holds them (`name_canonical`). */
const MADURO = "maduro moros nicolas";

describe("holdsEveryWordOf — one listed name holds every typed word", () => {
	it.each([
		["the middle name left out", "Nicolas Maduro", MADURO],
		["the patronymic left out", "Petr Aven", "aven petr olegovich"],
		["a middle initial", "Nicolas E. Maduro", MADURO],
		["the last name first", "Maduro, Nicolas", MADURO],
		["a comma and no space", "MADURO,Nicolas", MADURO],
		["accents", "Nicolás Maduro", MADURO],
		["spaces for hyphens", "Saif al Adel", "al-adel saif"],
		["a one-word name", "Hamas", "hamas"],
		["a company form left out", "Gas Nora", "gas nora sa de cv"],
		["a company form added", "Gas Nora LLC", "gas nora"],
		["another company form", "Gas Nora Limited", "gas nora sa de cv"],
		["a ship's prefix added", "MV Arctic Metagaz", "arctic metagaz"],
		["a ship's prefix on a ship listed by one letter", "MV Lady R", "r"],
		["a company known by one word", "Rosneft Ltd.", "rosneft jsc"],
		["a surname that is also a company form", "Ao Li", "li ao xiang"],
		["nothing but company forms", "The Company Ltd", "the company ltd"],
		[
			"a word the listed name has twice",
			"Matuq M. Matuq",
			"matuq mohammed matuq",
		],
	])("fits with %s", (_how, typed, listed) => {
		expect(holdsEveryWordOf(typed)(listed)).toBe(true);
	});

	it.each([
		["a word the listed name does not have", "Nicolas Maduro Guerra", MADURO],
		["one word of a longer name", "Maduro", MADURO],
		["one word typed twice", "Maduro Maduro", MADURO],
		["one word and an initial", "N. Maduro", MADURO],
		["part of a word", "Nico Maduro", MADURO],
		["one shared word and a company form", "Arctic LLC", "arctic metagaz"],
		["only a company form in common", "Ltd", "hengli ltd"],
		["nothing typed", "  ", MADURO],
	])("does not fit with %s", (_how, typed, listed) => {
		expect(holdsEveryWordOf(typed)(listed)).toBe(false);
	});
});

describe("holdsEveryWordOf — every name on the frozen OFAC list", () => {
	const names = gunzipSync(readFileSync(SNAPSHOT))
		.toString("utf8")
		.trim()
		.split("\n")
		.map(
			(line) =>
				JSON.parse(line) as {
					readonly primary_name: string;
					readonly aliases: ReadonlyArray<{ readonly name: string }>;
				},
		)
		.flatMap(({ primary_name, aliases }) => [
			primary_name,
			...aliases.map(({ name }) => name),
		]);
	const missed = (type: (name: string) => string) =>
		names.filter((name) => !holdsEveryWordOf(type(name))(canonicalize(name)));

	it("fits itself typed as published, or in capitals with extra spaces", () => {
		expect(names.length).toBeGreaterThan(30_000);
		expect(missed((name) => name)).toEqual([]);
		expect(
			missed((name) => `  ${name.toUpperCase().replaceAll(" ", "   ")} `),
		).toEqual([]);
	});

	it("fits itself with MV or a company form added", () => {
		// Two companies are named with nothing but words for a kind of company.
		const nothingElse = ["PTE OOO", "LIMITED LIABILITY COMPANY MV"];
		expect(missed((name) => `MV ${name}`)).toEqual(nothingElse);
		expect(missed((name) => `${name} Ltd`)).toEqual(nothingElse);
	});
});

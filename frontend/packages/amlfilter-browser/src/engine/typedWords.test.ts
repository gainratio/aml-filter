import { describe, expect, it } from "vitest";
import { holdsEveryWordOf } from "./typedWords";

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

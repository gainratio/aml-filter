import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// README contract, enforced inside `pnpm gate`.
//
// The README is for the owner of a small business who was told to check customers
// against the sanctions lists. These checks catch what a careless edit breaks: the
// sentence that every other page repeats, the order of the sections, the limits, a
// docs page that nobody can reach, a link to something that moved. String and regex
// checks only, no Markdown parser. They guard facts and shape, not the prose.

const repoRoot = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../..",
);
const README = join(repoRoot, "README.md");
const DOCS = join(repoRoot, "docs");
const ARCHITECTURE_MAP = join(DOCS, "architecture/index.html");
/** The guide that goes through the app page by page. */
const GUIDE = join(DOCS, "QUICKSTART.md");
const APP_TEXTS = join(repoRoot, "frontend/app/src/locales/en");
/** The facts for other programs, with the day on which each size was measured. */
const MEASURED_FACTS = join(repoRoot, "frontend/app/public/llms.txt");

/** Both publish the README's first sentence as their description. */
const PACKAGE_JSONS = ["frontend/package.json", "frontend/app/package.json"];

const MAX_BADGES = 3;
/** Long enough to explain the app, short enough to be read to the end. */
const MIN_WORDS = 300;
const MAX_WORDS = 600;

const FIRST_SECTION = "Try it";
const LAST_SECTIONS = ["When to use it", "What it does not do", "Learn more"];
/** Between the two, the README says what the app can do. */
const MAX_FEATURE_SECTIONS = 2;

/** Engineering words and hype. What they mean is said in plain words instead. */
const BANNED =
	/fail[- ]closed|\bgate\b|portfolio|production[- ]ready|blazing|\brobust\b|enterprise[- ]grade|seamless|receipt|client[- ]side|in[- ]tab|on[- ]device|\bedge\b(?! or)|cryptograph|attest|embedding|\bSQLite\b|\bWASM\b/i;

/** A size or a count that is wrong again next month. */
const NUMBER_THAT_CHANGES = /\d\s?(?:MB|GB)\b|\b\d{1,3}(?:,\d{3})+\b/;
/** The one size that the README needs: on a phone plan, the first visit costs money. */
const FIRST_VISIT =
	/about (\d+) MB on a\s+computer and (?:about )?(\d+) MB on a\s+phone/;

const page = (path: string): string => readFileSync(path, "utf8");

const withoutCodeBlocks = (markdown: string): string =>
	markdown.replace(/^```[\s\S]*?^```/gm, "");

/** What a reader reads: no code blocks, no pictures, no link targets. */
const prose = (markdown: string): string =>
	withoutCodeBlocks(markdown)
		.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
		.replace(/\]\([^)]*\)/g, "]");

const headings = (markdown: string): string[] =>
	[...withoutCodeBlocks(markdown).matchAll(/^#{1,6} (.+)$/gm)].map(
		(match) => match[1] ?? "",
	);

const firstVisitSizes = (text: string): string[] =>
	FIRST_VISIT.exec(text)?.slice(1) ?? [];

/** The address GitHub gives a heading. */
const anchor = (heading: string): string =>
	heading
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.trim()
		.toLowerCase()
		.replace(/[^\p{L}\p{N}_\s-]/gu, "")
		.replace(/\s/g, "-");

function section(heading: string): string {
	const [, rest = ""] = readme.split(`\n## ${heading}\n`);
	return rest.split("\n## ")[0] ?? "";
}

/** Every text that the app shows, with "{{count}}" where it puts a number. */
const textsIn = (node: unknown): string[] =>
	typeof node === "string"
		? [node]
		: Object.values(node as object).flatMap(textsIn);

/** What a page tells the reader to look for in the app: a button, a field, a page.
 * It is in bold, like links, quotes and whole sentences, which are left out here. */
const labelsIn = (markdown: string): string[] =>
	[...prose(markdown).matchAll(/\*\*([^*]+)\*\*/g)]
		.map((match) => (match[1] ?? "").replace(/\s+/g, " "))
		.filter((label) => !/[[".]/.test(label));

interface Link {
	readonly from: string;
	readonly target: string;
	readonly file: string;
}

/** Every link from a page to something in this repository. */
function linksFrom(path: string): Link[] {
	return [
		...withoutCodeBlocks(page(path)).matchAll(
			/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
		),
	]
		.map((match) => match[1] ?? "")
		.filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target))
		.map((target) => {
			const [name = ""] = target.split("#");
			return {
				from: relative(repoRoot, path),
				target,
				file: name === "" ? path : resolve(dirname(path), name),
			};
		});
}

/** Follows the links from the README, page by page. */
function linksFromReadme(): { links: Link[]; files: Set<string> } {
	const links: Link[] = [];
	const files = new Set([README]);
	for (const path of files) {
		if (!path.endsWith(".md") || !existsSync(path)) {
			continue;
		}
		for (const link of linksFrom(path)) {
			links.push(link);
			files.add(link.file);
		}
	}
	return { links, files };
}

function works({ target, file }: Link): boolean {
	const [, heading] = target.split("#");
	if (!existsSync(file)) {
		return false;
	}
	return (
		heading === undefined ||
		!file.endsWith(".md") ||
		headings(page(file)).some((text) => anchor(text) === heading)
	);
}

const readme = page(README);

describe("README contract", () => {
	it("opens with the name and the sentence that every package repeats", () => {
		const [title, sentence] = readme
			.split("\n")
			.filter((line) => line.trim() !== "");
		expect(title).toBe("# AML-Filter");
		for (const path of PACKAGE_JSONS) {
			const { description } = JSON.parse(page(join(repoRoot, path))) as {
				description?: string;
			};
			expect(description, path).toBe(sentence);
		}
	});

	it("is short enough to be read to the end, with few badges", () => {
		const words = prose(readme)
			.split(/\s+/)
			.filter((word) => /\w/.test(word));
		expect(words.length).toBeGreaterThanOrEqual(MIN_WORDS);
		expect(words.length).toBeLessThanOrEqual(MAX_WORDS);
		expect(readme.split("[![").length - 1).toBeLessThanOrEqual(MAX_BADGES);
	});

	it("starts with trying it and ends with the limits and where to read on", () => {
		const sections = [...readme.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
		expect(sections[0]).toBe(FIRST_SECTION);
		expect(sections.slice(-LAST_SECTIONS.length)).toEqual(LAST_SECTIONS);
		expect(sections.length).toBeLessThanOrEqual(
			1 + MAX_FEATURE_SECTIONS + LAST_SECTIONS.length,
		);
	});

	it("lets a visitor try the live page with a listed name, on a phone too", () => {
		const tryIt = section(FIRST_SECTION);
		expect(tryIt).toContain("](https://aml-filter.com/screen)");
		expect(tryIt).toContain("`Vladimir Putin`");
		expect(tryIt).toMatch(/phone or tablet starts with the US\s+list/i);
	});

	it("says what the first visit downloads, in the numbers last measured", () => {
		const measured = firstVisitSizes(page(MEASURED_FACTS));
		expect(measured).toHaveLength(2);
		expect(firstVisitSizes(section(FIRST_SECTION))).toEqual(measured);
	});

	it("says what the app can't do, and never the opposite", () => {
		const limits = section("What it does not do");
		expect(limits).toMatch(
			/not legal advice and not a compliance product[\s\S]*Someone qualified has to compare\s+each match with the official list and decide\. Don't rely on it to meet a legal obligation\./,
		);
		expect(limits).toContain("It can't clear anyone.");
		expect(limits).toMatch(/politicians \(PEPs\), news reports/);
		// The lists are cached, but there is no service worker: no network, no page.
		expect(limits).toContain("There is no offline mode.");
		expect(prose(readme)).toMatch(/no search finds every\s+spelling/i);
		expect(prose(readme)).not.toMatch(
			/works offline|offline[- ]capable|offline first|never miss|can't miss/i,
		);
	});

	it("says where the customer page checks less than the search", () => {
		expect(section("What it finds")).toMatch(
			/Customers page\s[^.]*can miss names the search\s+finds/,
		);
		expect(section("What it keeps for you")).toMatch(
			/phone, a tablet or a computer with little memory checks them on the US list only/,
		);
	});

	it("names only pages, buttons and fields that the app has", () => {
		const texts = readdirSync(APP_TEXTS).flatMap((name) =>
			textsIn(JSON.parse(page(join(APP_TEXTS, name)))),
		);
		const inTheApp = (label: string) => {
			const wanted = label.replace(/\d+/, "{{count}}");
			return texts.some(
				(text) => text === wanted || text.startsWith(`${wanted} (`),
			);
		};
		for (const path of [README, GUIDE]) {
			const labels = labelsIn(page(path));
			expect(labels, path).toContain("Search all 4 lists");
			expect(
				labels.filter((label) => !inTheApp(label)),
				path,
			).toEqual([]);
		}
	});

	it("uses no engineering words and no number that changes", () => {
		const text = prose(readme).replace(FIRST_VISIT, "");
		expect(text).not.toMatch(BANNED);
		expect(text).not.toMatch(NUMBER_THAT_CHANGES);
	});

	it("leads to every page in docs/, by links that work", () => {
		const { links, files } = linksFromReadme();
		expect(links.filter((link) => !works(link))).toEqual([]);
		const pages = readdirSync(DOCS)
			.filter((name) => name.endsWith(".md"))
			.map((name) => join(DOCS, name));
		expect(pages.length).toBeGreaterThan(0);
		expect(
			[...pages, ARCHITECTURE_MAP].filter((path) => !files.has(path)),
		).toEqual([]);
	});
});

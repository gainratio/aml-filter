import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIRST_VISIT_MB, FIRST_VISIT_PHONE_MB } from "./lib/firstVisit";

const APP_ROOT = join(import.meta.dirname, "..");
const PUBLIC_ROOT = join(APP_ROOT, "public");
const ORIGIN = "https://aml-filter.com";
const REPO_URL = "https://github.com/gainratio/aml-filter";
/** What the project is, in the one sentence it uses everywhere. The README test
 * compares it with the README's first line. */
const { description: SENTENCE } = JSON.parse(readAppFile("package.json")) as {
	readonly description: string;
};
/** Static acquisition/trust pages. No executable JS, no inline styles: the CSP allows neither. */
const GUIDE_ROUTES = [
	"/ofac-check/",
	"/sanctions-screening/",
	"/sanctions-screening-without-uploading-data/",
	"/eu-sanctions-list/",
	"/trust/",
] as const;

/** Every page that somebody may send to somebody else. */
const SHARED_PAGES = [
	"index.html",
	"screen.html",
	...GUIDE_ROUTES.map((route) => `public${route}index.html`),
];

function readAppFile(relativePath: string): string {
	return readFileSync(join(APP_ROOT, relativePath), "utf8");
}

function readPublicFile(relativePath: string): string {
	return readFileSync(join(PUBLIC_ROOT, relativePath), "utf8");
}

function parseHtml(relativePath: string): Document {
	return new DOMParser().parseFromString(
		readAppFile(relativePath),
		"text/html",
	);
}

function metaContent(document: Document, selector: string): string | null {
	return document.querySelector<HTMLMetaElement>(selector)?.content ?? null;
}

/** The home page's headline, as a reader sees it. */
function headline(): string {
	const { hero } = JSON.parse(readAppFile("src/locales/en/landing.json")) as {
		readonly hero: { readonly title: string };
	};
	return hero.title.replace(/<[^>]+>/g, "");
}

/** The link preview, what search engines read, and the home page before and after
 * the app has started. */
function frontPageText(): string {
	const document = parseHtml("index.html");
	const { demoFooter, layoutFooter } = JSON.parse(
		readAppFile("src/locales/en/common.json"),
	) as { readonly demoFooter: object; readonly layoutFooter: string };
	return [
		...[
			...document.querySelectorAll(
				'title, meta[content], script[type="application/ld+json"]',
			),
		].map((node) => node.getAttribute("content") ?? node.textContent),
		document.querySelector("#root")?.textContent,
		readAppFile("src/locales/en/landing.json"),
		JSON.stringify(demoFooter),
		layoutFooter,
	].join("\n");
}

/** Promises the app can't keep, and words that only an engineer knows. */
const NEVER_WRITTEN = [
	[
		"that it is fine to deal with somebody",
		/\bsafe(ly)?\b|all clear|\bcleared\b|not sanctioned/i,
	],
	[
		"that no name is missed",
		/never (a |miss|wrong|show)|(?<!no search )finds every|guarantee|always finds/i,
	],
	[
		"that it works without a connection",
		/(?<!no )\boffline\b|without an? (internet )?connection/i,
	],
	[
		"what only an engineer understands",
		/signed bundle|content-addressed|fail-closed|egress|backend|SaaS|delta|in-tab|local-first|KYC tier|MiniLM|SQLite/i,
	],
] as const;

describe("static discovery artifacts", () => {
	test("the root document is crawlable before React boots", () => {
		const document = parseHtml("index.html");

		expect(document.title).toBe(
			"Free Sanctions Screening in Your Browser | AML-Filter",
		);
		expect(
			document.querySelector('link[rel="canonical"]')?.getAttribute("href"),
		).toBe(`${ORIGIN}/`);
		expect(document.querySelector("h1")?.textContent).toContain("AML-Filter");
		expect(
			document.querySelector("#root")?.textContent?.replace(/\s+/g, " "),
		).toContain("not a compliance product");
	});

	test("every description a search engine or assistant reads starts with the same sentence", () => {
		const document = parseHtml("index.html");
		const structured = JSON.parse(
			document.querySelector('script[type="application/ld+json"]')
				?.textContent ?? "{}",
		) as { readonly description?: string };
		const llmsSummary = readPublicFile("llms.txt").match(/^> (.*)$/m)?.[1];

		for (const description of [
			metaContent(document, 'meta[name="description"]'),
			metaContent(document, 'meta[property="og:description"]'),
			metaContent(document, 'meta[name="twitter:description"]'),
			structured.description,
			llmsSummary,
		]) {
			expect(description?.startsWith(SENTENCE), description ?? "missing").toBe(
				true,
			);
		}
	});

	test.each(NEVER_WRITTEN)(
		"the page, its link preview and llms.txt never say %s",
		(_promise, wording) => {
			const everything = `${frontPageText()}\n${readPublicFile("llms.txt")}`;
			expect(everything).not.toMatch(wording);
		},
	);

	test("the front page leaves the exact terms to /trust", () => {
		// The reader is a small-business owner, not an engineer. /trust, llms.txt
		// and the docs explain these words; the front page does without them.
		expect(frontPageText()).not.toMatch(/ed25519|sha-?256|chunk/i);
	});

	test("the crawlable copy describes a live product, never a demo", () => {
		// The claim: the landing describes the live product truthfully. The
		// pre-React HTML and llms.txt are what crawlers and answer engines read.
		expect(readAppFile("index.html")).not.toMatch(/\bdemo(nstration)?\b/i);
		expect(readPublicFile("llms.txt")).not.toMatch(/\bdemo(nstration)?\b/i);
	});

	test("the root document publishes Open Graph, Twitter, and JSON-LD metadata", () => {
		const document = parseHtml("index.html");

		expect(metaContent(document, 'meta[property="og:title"]')).toBe(
			document.title,
		);
		expect(
			metaContent(document, 'meta[property="og:description"]'),
		).toBeTruthy();
		expect(metaContent(document, 'meta[property="og:url"]')).toBe(`${ORIGIN}/`);
		expect(metaContent(document, 'meta[name="twitter:title"]')).toBe(
			document.title,
		);

		const schema = document.querySelector(
			'script[type="application/ld+json"]',
		)?.textContent;
		expect(schema).toBeTruthy();
		const structured = JSON.parse(schema ?? "{}") as Record<string, unknown>;
		expect(structured).toMatchObject({
			"@context": "https://schema.org",
			"@type": "SoftwareApplication",
			name: "AML-Filter",
			url: `${ORIGIN}/`,
			applicationCategory: "BusinessApplication",
			isAccessibleForFree: true,
			offers: {
				"@type": "Offer",
				price: "0",
				priceCurrency: "USD",
			},
			license: "https://opensource.org/licenses/MIT",
			codeRepository: REPO_URL,
			publisher: {
				"@type": "Organization",
				name: "GainRatio",
				url: "https://open-source.gainratio.com/",
			},
		});
		expect(structured.keywords).toContain("OFAC SDN check");
	});

	test("the search page has one heading, before and after the app has started", () => {
		const { header } = JSON.parse(
			readAppFile("src/locales/en/screen.json"),
		) as { readonly header: { readonly title: string } };
		expect(parseHtml("screen.html").querySelector("h1")?.textContent).toBe(
			header.title,
		);
	});

	test("the picture for shared links is one that other apps can show", () => {
		// WhatsApp, LinkedIn, X and Slack show a PNG of this size, and no SVG.
		const png = readFileSync(join(PUBLIC_ROOT, "share.png"));
		expect(png.toString("latin1", 1, 4)).toBe("PNG");
		expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
	});

	test.each(SHARED_PAGES)("%s shows that picture when it is shared", (page) => {
		const document = parseHtml(page);
		const meta = (name: string) =>
			metaContent(document, `meta[property="${name}"], meta[name="${name}"]`);

		expect(meta("og:image")).toBe(`${ORIGIN}/share.png`);
		expect(meta("og:image:width")).toBe("1200");
		expect(meta("og:image:height")).toBe("630");
		expect(meta("twitter:image")).toBe(`${ORIGIN}/share.png`);
		expect(meta("twitter:card")).toBe("summary_large_image");
		// The headline is in the picture too. When it changes, run
		// scripts/share-card.mjs to draw the picture again.
		expect(meta("og:image:alt")).toContain(headline());
		expect(
			document.querySelectorAll('meta[property="og:image:alt"]'),
		).toHaveLength(1);
		expect(meta("twitter:image:alt")).toContain(headline());
	});

	test("robots.txt permits search and AI crawlers and advertises the sitemap", () => {
		const robots = readPublicFile("robots.txt");

		expect(robots).toContain("User-agent: *\nAllow: /");
		expect(robots).toContain("User-agent: OAI-SearchBot\nAllow: /");
		expect(robots).toContain("User-agent: Claude-SearchBot\nAllow: /");
		expect(robots).toContain("User-agent: PerplexityBot\nAllow: /");
		// Search/fetch crawlers are allowed. Model-training crawlers are intentionally
		// left to Cloudflare's managed Content Signals policy, so the static file never
		// publishes an Allow that the edge prepends with a contradictory Disallow.
		expect(robots).not.toContain("User-agent: GPTBot\nAllow: /");
		expect(robots).not.toContain("User-agent: ClaudeBot\nAllow: /");
		expect(robots).not.toContain("Disallow: /");
		expect(robots).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
	});

	test("sitemap.xml contains only canonical public discovery routes", () => {
		const sitemap = new DOMParser().parseFromString(
			readPublicFile("sitemap.xml"),
			"application/xml",
		);
		const locations = [...sitemap.querySelectorAll("url > loc")].map(
			(node) => node.textContent,
		);

		expect(sitemap.querySelector("parsererror")).toBeNull();
		expect(locations).toEqual([
			`${ORIGIN}/`,
			...GUIDE_ROUTES.map((route) => `${ORIGIN}${route}`),
			`${ORIGIN}/screen`,
		]);
	});

	test("guide pages are static, canonical, and CSP-safe", () => {
		for (const route of GUIDE_ROUTES) {
			const html = readPublicFile(`${route.slice(1)}index.html`);
			const document = new DOMParser().parseFromString(html, "text/html");

			expect(document.querySelectorAll("h1")).toHaveLength(1);
			expect(
				document.querySelector('link[rel="canonical"]')?.getAttribute("href"),
			).toBe(`${ORIGIN}${route}`);
			expect(
				document
					.querySelector('meta[name="description"]')
					?.getAttribute("content"),
			).toBeTruthy();
			expect(html).not.toMatch(/<style[\s>]/i);
			expect(html).not.toMatch(/\sstyle\s*=/i);
			const scripts = [...document.querySelectorAll("script")];
			expect(scripts.length).toBeGreaterThan(0);
			for (const script of scripts) {
				expect(script.getAttributeNames()).toEqual(["type"]);
				expect(script.getAttribute("type")).toBe("application/ld+json");
				expect(() => JSON.parse(script.textContent ?? "")).not.toThrow();
			}
			expect(
				html.replace(
					/<script type="application\/ld\+json">[\s\S]*?<\/script>/g,
					"",
				),
			).not.toMatch(/<script[\s>]/i);
			expect(html).toContain('href="/screen"');
		}
	});

	test("the FAQ search engines read is the FAQ on the page", () => {
		const squash = (text: string) => text.replace(/\s+/g, " ").trim();
		for (const route of GUIDE_ROUTES) {
			const document = parseHtml(`public${route}index.html`);
			const shown = [...document.querySelectorAll("details")].map((item) => [
				squash(item.querySelector("summary")?.textContent ?? ""),
				squash(item.querySelector("p")?.textContent ?? ""),
			]);
			const published = [...document.querySelectorAll("script")]
				.map((script) => JSON.parse(script.textContent ?? "{}"))
				.filter((block) => block["@type"] === "FAQPage")
				.flatMap((block) => block.mainEntity)
				.map((item) => [item.name, item.acceptedAnswer.text]);
			expect(published, route).toEqual(shown);
		}
	});

	test("every page gives the same size for the first download", () => {
		// The lists grow, so the number changes. The app reads it from
		// src/lib/firstVisit.ts; a page that is not part of the app has to repeat it.
		const known = [FIRST_VISIT_MB, FIRST_VISIT_PHONE_MB].map(String);
		const sizesIn = (file: string) =>
			[...readAppFile(file).matchAll(/(\d+)\s?MB/g)].map(([, size]) => size);
		for (const file of ["index.html", "screen.html", "public/llms.txt"]) {
			expect(sizesIn(file), file).toContain(known[0]);
			expect(known, file).toEqual(expect.arrayContaining(sizesIn(file)));
		}
		for (const file of [
			...GUIDE_ROUTES.map((route) => `public${route}index.html`),
			"src/locales/en/landing.json",
			"src/locales/en/screen.json",
		]) {
			expect(sizesIn(file), file).toEqual([]);
		}
	});

	test("a guide that talks about spelling also says that a search can miss one", () => {
		const aboutSpelling = GUIDE_ROUTES.map((route) => ({
			route,
			text: parseHtml(`public${route}index.html`).body.textContent ?? "",
		})).filter((page) => /spell/i.test(page.text));
		expect(aboutSpelling.length).toBeGreaterThan(0);
		for (const { route, text } of aboutSpelling) {
			expect(text, route).toMatch(/no search finds every spelling/i);
		}
	});

	test("the guide says that only the open Customers page checks customers again", () => {
		// The Review and Settings pages start no search engine, so a reader who only
		// opens those would wait for a check that never comes.
		const guide = parseHtml("public/sanctions-screening/index.html");
		expect(guide.body.textContent?.replace(/\s+/g, " ")).toContain(
			"The Customers page also checks your saved customers again when a list has changed, but only while you have it open",
		);
	});

	test("whoever comes for an OFAC check learns that OFAC has lists we don't search", () => {
		const guide = parseHtml("public/ofac-check/index.html").body.textContent;
		expect(guide).toContain("OFAC's other lists");
		expect(readPublicFile("llms.txt")).toContain(
			"Not covered: OFAC's lists other than the SDN list",
		);
	});

	test("llms.txt is concise, factual, linked, and carries the product disclaimer", () => {
		const llms = readPublicFile("llms.txt");

		expect(llms).toContain("# AML-Filter");
		expect(llms).toContain(`(${ORIGIN}/)`);
		expect(llms).toContain(`](${ORIGIN}/screen)`);
		for (const route of GUIDE_ROUTES) {
			expect(llms).toContain(`${ORIGIN}${route}`);
		}
		expect(llms).toContain(REPO_URL);
		expect(llms).toContain("https://open-source.gainratio.com/");
		expect(llms).toContain("/bundle/origin/latest");
		expect(llms).toContain("Ed25519");
		expect(llms).not.toContain("currently private");
		expect(llms).toContain("not a compliance product");
		expect(llms).toContain("No search finds every spelling");
		expect(llms.split("\n").length).toBeLessThan(40);
	});

	// The repository is PUBLIC (MIT). It was private once, and both this file and
	// the shipped copy asserted that — so the live site actively told readers the
	// source was unavailable. The guard is inverted rather than deleted: a reader
	// who wants the code must be able to find it from the page they are on.
	test("the rendered app links the public source repository", () => {
		const common = readAppFile("src/locales/en/common.json");
		const layout = readAppFile("src/components/Layout.tsx");
		expect(common).toContain("layoutFooterSource");
		expect(layout).toContain(REPO_URL);
		expect(layout).toContain('t("layoutFooterSource")');
	});
});

describe("route delivery contract", () => {
	test.each([
		["index.html", `${ORIGIN}/`],
		["screen.html", `${ORIGIN}/screen`],
	])("%s is self-canonical and indexable", (file, canonical) => {
		const document = parseHtml(file);

		expect(
			document.querySelector('link[rel="canonical"]')?.getAttribute("href"),
		).toBe(canonical);
		expect(metaContent(document, 'meta[name="robots"]')).toBe("index, follow");
		expect(document.querySelector("h1")).not.toBeNull();
	});

	test.each(["customers.html", "review.html", "settings.html"])(
		"%s keeps workstation state out of search results",
		(file) => {
			const document = parseHtml(file);

			expect(metaContent(document, 'meta[name="robots"]')).toBe(
				"noindex, nofollow",
			);
			expect(document.querySelector('link[rel="canonical"]')).toBeNull();
		},
	);

	test("Cloudflare Pages has explicit route normalization and no SPA catch-all", () => {
		const redirects = readPublicFile("_redirects");

		expect(redirects).toContain("/screen/ /screen 301");
		expect(redirects).toContain("/customers/ /customers 301");
		expect(redirects).not.toMatch(/^\/\*\s+\/index\.html\s+200$/m);
	});

	test("a top-level noindex 404 document opts out of implicit SPA fallback", () => {
		const document = new DOMParser().parseFromString(
			readPublicFile("404.html"),
			"text/html",
		);

		expect(document.title).toContain("Not Found");
		expect(metaContent(document, 'meta[name="robots"]')).toBe(
			"noindex, nofollow",
		);
		expect(document.querySelector("h1")?.textContent).toContain(
			"Page not found",
		);
	});
});

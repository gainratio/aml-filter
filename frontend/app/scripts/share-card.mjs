// Draws public/share.png, the picture that WhatsApp, LinkedIn, X and Slack show next to
// a link to this site. Run it when the home page's headline or the logo changes:
//
//   node scripts/share-card.mjs
//
// It uses the same browser as the tests and the fonts of the computer it runs on.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const SIZE = { width: 1200, height: 630 };
const appFile = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

const { hero } = JSON.parse(
	await readFile(appFile("src/locales/en/landing.json"), "utf8"),
);
const logo = await readFile(appFile("public/logo.svg"), "utf8");

const card = `<!doctype html>
<meta charset="utf-8">
<style>
	* { box-sizing: border-box; margin: 0; }
	body {
		width: ${SIZE.width}px; height: ${SIZE.height}px; padding: 62px 84px 56px;
		display: flex; flex-direction: column;
		background: #f2f7f6; border-top: 14px solid #102a2b; color: #0d2224;
		font: 36px/1.4 system-ui, sans-serif;
	}
	header { display: flex; align-items: center; gap: 20px; font: 700 44px Georgia, serif; }
	svg { width: 80px; height: 80px; }
	h1 { font: 700 86px/1.1 Georgia, serif; letter-spacing: -0.015em; margin: 38px 0 28px; }
	em { color: #0f766e; }
	footer { margin-top: auto; display: flex; justify-content: space-between; font-weight: 600; }
	footer b { color: #0f766e; }
</style>
<header>${logo} AML-Filter</header>
<h1>${hero.title}</h1>
<p>US, EU, UN and UK lists, searched in your own browser.</p>
<footer><span>Free, no sign-up</span><b>aml-filter.com</b></footer>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: SIZE });
await page.setContent(card);
await page.screenshot({ path: appFile("public/share.png") });
await browser.close();

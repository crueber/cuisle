// Renders scripts/site/og-card.html to docs/social-preview.png (1200×630), the social card for GitHub and the project page.
// Run from the repo root: node scripts/site/og-card.mjs   (uses the frontend's Playwright Chromium)
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "frontend/package.json"));
const { chromium } = require("playwright");
const out = process.argv[2] ?? path.join(root, "docs/social-preview.png");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(root, "scripts/site/og-card.html")).href);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out });
await browser.close();
console.log(out);

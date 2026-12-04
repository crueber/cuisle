import { test, expect, type Page } from "@playwright/test";
import { JIRA_STYLE, NOW_1421, TIMEZONE, UPDATE_AVAILABLE, openApp, openTicket, seed, stubMedia, type MockHooks } from "../ticketHelpers";

// App rule (AGENTS invariant 16): nothing in Cuisle scrolls sideways — not the window, not a screen, not a panel, not a
// box inside the ticket modal. Every element that could scroll horizontally must have no horizontal overflow.
// Configure once did in the app's WebKit webview (CSS multi-column fragmented past the right edge) while Chromium looked
// fine, so run this locally with `--browser=webkit` too when touching layout.

const SIZES = [
  [1920, 1080],
  [1800, 1190],
  [1440, 900],
  [1280, 720],
  [1024, 640],
] as const;

test.use({ timezoneId: TIMEZONE });

/** Every element whose content is wider than its box and that would scroll (or is the page itself). */
async function sidewaysScrollers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.scrollingElement as HTMLElement;
    if (root.scrollWidth > root.clientWidth + 1) out.push(`page sw=${root.scrollWidth} cw=${root.clientWidth}`);
    // the window itself never scrolls either way: each screen is a fixed frame whose panels scroll (an absolutely
    // positioned sr-only label inside a scroller with no positioning context once stretched Configure's page downward)
    if (root.scrollHeight > root.clientHeight + 1) out.push(`page sh=${root.scrollHeight} ch=${root.clientHeight}`);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const ox = getComputedStyle(el).overflowX;
      if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1) {
        out.push(`${el.tagName.toLowerCase()}.${String(el.className).trim().replace(/\s+/g, ".")} sw=${el.scrollWidth} cw=${el.clientWidth}`);
      }
    }
    return out;
  });
}

// Every screen in both styles (ux-spec §9.4 Style): the Jira style's Inter is wider than IBM Plex Sans Condensed.
const STYLES: ReadonlyArray<readonly [string, MockHooks | undefined]> = [
  ["", undefined],
  [" (Jira style)", JIRA_STYLE],
];

for (const [w, h] of SIZES) for (const [styleLabel, styleHooks] of STYLES) {
  test.describe(`${w}x${h}${styleLabel}`, () => {
    test.use({ viewport: { width: w, height: h } });

    test.beforeEach(async ({ page }) => {
      await seed(page, NOW_1421, styleHooks);
      await stubMedia(page);
      await openApp(page);
    });

    test("person view never scrolls sideways", async ({ page }) => {
      expect(await sidewaysScrollers(page)).toEqual([]);
    });

    test("whole board never scrolls sideways", async ({ page }) => {
      await page.keyboard.press("b");
      await page.locator(".board-row-key").first().waitFor();
      expect(await sidewaysScrollers(page)).toEqual([]);
    });

    test("whole board grouped by status never scrolls sideways", async ({ page }) => {
      await page.keyboard.press("b");
      await page.locator(".board-row-key").first().waitFor();
      await page.keyboard.press("g");
      await page.locator(".board-sec").first().waitFor();
      expect(await sidewaysScrollers(page)).toEqual([]);
      // nothing in the board pokes out of the main area to the right (a clipped overflow would not show as a scroller)
      const over = await page.evaluate(() => {
        const main = document.querySelector<HTMLElement>(".sf-main")!.getBoundingClientRect();
        return Array.from(document.querySelectorAll<HTMLElement>(".board-sec-head, .board-row, .board-controls"))
          .filter((e) => e.getBoundingClientRect().right > main.right + 1 || e.getBoundingClientRect().left < main.left - 1)
          .map((e) => e.className);
      });
      expect(over).toEqual([]);
      // no section header clips its own text (the wording gives way instead)
      const clipped = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>(".board-sec-head"))
          .filter((h) => h.scrollWidth > h.clientWidth + 1)
          .map((h) => `${h.dataset.secHead} sw=${h.scrollWidth} cw=${h.clientWidth}`),
      );
      expect(clipped).toEqual([]);
    });

    test("configure never scrolls sideways", async ({ page }) => {
      await page.keyboard.press(",");
      await page.locator(".cfg-screen").waitFor();
      await page.locator("#sec-mapping .cfg-section").waitFor(); // the sections render once the config has loaded
      await page.locator('.cfg-grid[data-balanced="true"]').waitFor();
      await page.waitForLoadState("networkidle");
      expect(await sidewaysScrollers(page)).toEqual([]);
      // The columns balance themselves: no column is longer than another by more than its tallest section.
      await page.waitForTimeout(300);
      const spread = await page.evaluate(() => {
        const cols = Array.from(document.querySelectorAll<HTMLElement>(".cfg-col"));
        const hs = cols.map((c) => c.getBoundingClientRect().height);
        const tallest = Math.max(...Array.from(document.querySelectorAll<HTMLElement>(".cfg-anchor")).map((a) => a.offsetHeight));
        return { n: cols.length, diff: Math.max(...hs) - Math.min(...hs), tallest };
      });
      if (spread.n > 1) expect(spread.diff).toBeLessThanOrEqual(spread.tallest + 24);
    });

    test("ticket modal (code block, table, long text) never scrolls sideways", async ({ page }) => {
      await openTicket(page, "MOB-1421");
      expect(await sidewaysScrollers(page)).toEqual([]);
    });

    test("key legend opens over the screen, inside the window, without scrolling it", async ({ page }) => {
      await expectKeyLegendInPlace(page);
    });

    test("a toast floats at the bottom of the window without scrolling it", async ({ page }) => {
      await expectToastInPlace(page);
    });
  });
}

/** Toasts float over the bottom of the window (the stack once sat in the page flow under the full-height screen, so a
 *  toast made the window scroll and you had to scroll down to read it). `U` raises one on any screen. */
async function expectToastInPlace(page: Page): Promise<void> {
  await page.keyboard.press("u");
  const toast = page.locator(".toasts .toast").last();
  await toast.waitFor();
  expect(await sidewaysScrollers(page)).toEqual([]);
  const box = await toast.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, st: document.scrollingElement!.scrollTop, vw: innerWidth, vh: innerHeight };
  });
  expect(box.st).toBe(0);
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(box.vw);
  expect(box.bottom).toBeLessThanOrEqual(box.vh);
  expect(box.top).toBeGreaterThan(box.vh / 2); // at the bottom, not under the header
  await expect(toast).toBeInViewport();
}

/** The "?" key legend floats over the screen under the header (it once sat in the page flow, so opening it scrolled the
 *  window down to it): the window never scrolls, the popover stays inside it and scrolls itself when the window is short. */
async function expectKeyLegendInPlace(page: Page): Promise<void> {
  await page.keyboard.press("?");
  const legend = page.getByRole("dialog", { name: "Keys and pulse legend" });
  await legend.waitFor();
  expect(await sidewaysScrollers(page)).toEqual([]);
  const box = await legend.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, st: document.scrollingElement!.scrollTop, vw: innerWidth, vh: innerHeight };
  });
  expect(box.st).toBe(0);
  expect(box.top).toBeGreaterThan(0);
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.bottom).toBeLessThanOrEqual(box.vh);
  expect(box.right).toBeLessThanOrEqual(box.vw);
  // its last row is reachable inside the popover
  const last = legend.locator(".keylegend-row").last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(legend).toHaveCount(0);
}

// The same toast on Configure and History, whose screens fill the window too.
test.describe("1024x640 toast on other screens", () => {
  test.use({ viewport: { width: 1024, height: 640 } });
  test.beforeEach(async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
  });
  test("on Configure", async ({ page }) => {
    await page.keyboard.press(",");
    await page.locator("#sec-mapping .cfg-section").waitFor();
    await expectToastInPlace(page);
  });
  test("on History", async ({ page }) => {
    await page.keyboard.press("h");
    await page.locator(".hs-row").first().waitFor();
    await expectToastInPlace(page);
  });
});

// Large text is the tallest legend: at the smallest size it has to scroll inside itself.
test.describe("1024x640 large text", () => {
  test.use({ viewport: { width: 1024, height: 640 } });
  test("key legend opens over the screen, inside the window, without scrolling it", async ({ page }) => {
    await seed(page, NOW_1421, { settings: { text_size: "large" } });
    await stubMedia(page);
    await openApp(page);
    await expectKeyLegendInPlace(page);
  });
});

// The same rule with the header's Update button showing (ADR 0016): it takes room from the tabs, never from the page.
for (const [w, h] of SIZES) for (const [styleLabel, styleHooks] of STYLES) {
  test.describe(`${w}x${h} with an update available${styleLabel}`, () => {
    test.use({ viewport: { width: w, height: h } });

    test.beforeEach(async ({ page }) => {
      await seed(page, NOW_1421, { ...UPDATE_AVAILABLE, ...styleHooks });
      await stubMedia(page);
      await openApp(page);
      await page.getByRole("button", { name: "Update to v1.3.0" }).waitFor();
    });

    test("person view never scrolls sideways", async ({ page }) => {
      expect(await sidewaysScrollers(page)).toEqual([]);
      // the header's right cluster stays inside the window
      const right = await page.locator("header.sf-header button.sf-header__configure").last().evaluate((el) => el.getBoundingClientRect().right);
      expect(right).toBeLessThanOrEqual(w);
    });

    test("whole board never scrolls sideways", async ({ page }) => {
      await page.keyboard.press("b");
      await page.locator(".board-row-key").first().waitFor();
      expect(await sidewaysScrollers(page)).toEqual([]);
    });
  });
}

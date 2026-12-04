import { test, expect, type Page } from "@playwright/test";
import { JIRA_STYLE, NOW_1421, TIMEZONE, openApp, seed, stubMedia, type MockHooks } from "../ticketHelpers";

// History mode (ux-spec §17; docs/features/history/PLAN.md): the mode dropdown replaces the wordmark; H opens History on
// the person on screen; the Timeline and the Journal at every period; a row opens the ticket modal and J steps through
// the screen's order; nothing scrolls sideways and the window never scrolls (invariant 16), in both styles and Large
// text, at five sizes. Run it in WebKit too (task e2e:webkit), the app's real engine.

test.use({ timezoneId: TIMEZONE });

async function openHistory(page: Page): Promise<void> {
  await page.keyboard.press("h");
  await page.locator(".hs-screen").waitFor();
  await page.locator(".hs-row").first().waitFor();
  // the full search lands after the debounce and replaces the local paint
  await expect(page.locator(".sf-header__label")).toContainText(/from the|showing/, { timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(450);
}

async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.scrollingElement as HTMLElement;
    if (root.scrollWidth > root.clientWidth + 1) out.push(`page sw=${root.scrollWidth} cw=${root.clientWidth}`);
    if (root.scrollHeight > root.clientHeight + 1) out.push(`page sh=${root.scrollHeight} ch=${root.clientHeight}`);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const ox = getComputedStyle(el).overflowX;
      if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1) {
        out.push(`${el.tagName.toLowerCase()}.${String(el.className).trim().replace(/\s+/g, ".")} sw=${el.scrollWidth} cw=${el.clientWidth}`);
      }
    }
    // nothing in History pokes out of the main area on the right (a clipped overflow would not show as a scroller)
    const main = document.querySelector<HTMLElement>(".hs-main");
    if (main) {
      const right = main.getBoundingClientRect().right;
      for (const el of Array.from(main.querySelectorAll<HTMLElement>(".hs-row, .hs-axisrow, .hs-card, .hs-title, .hs-bar"))) {
        if (el.getBoundingClientRect().right > right + 1) out.push(`${el.className} pokes out by ${Math.round(el.getBoundingClientRect().right - right)}px`);
      }
      for (const el of Array.from(main.querySelectorAll<HTMLElement>(".hs-axis__label"))) {
        const axis = el.parentElement!.getBoundingClientRect();
        if (el.getBoundingClientRect().right > axis.right + 2) out.push(`axis label ${el.textContent} past the track`);
      }
    }
    return out;
  });
}

for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 720], [1024, 640]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use({ viewport: { width: w, height: h } });

    test("Timeline and Journal (month), screenshots", async ({ page }) => {
      await seed(page, NOW_1421);
      await stubMedia(page);
      await openApp(page);
      await openHistory(page);
      expect(await layoutProblems(page)).toEqual([]);
      await page.mouse.move(0, 0);
      await expect(page).toHaveScreenshot(`history-timeline-month-${w}x${h}.png`, { animations: "disabled", maxDiffPixelRatio: 0.02 });
      await page.keyboard.press("v");
      await page.locator(".hs-journal").waitFor();
      expect(await layoutProblems(page)).toEqual([]);
      await expect(page).toHaveScreenshot(`history-journal-month-${w}x${h}.png`, { animations: "disabled", maxDiffPixelRatio: 0.02 });
    });
  });
}

test.describe("1920x1080", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("the year, the mode dropdown, and a row into the ticket modal with J following the screen", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    await expect(page.getByRole("button", { name: /^Mode: Sync up/ })).toBeVisible();
    await openHistory(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Iris Calloway");
    await page.keyboard.press("y");
    await expect(page.locator(".hs-period__label")).toHaveText("24 Nov 2025 – 23 Nov 2026");
    await page.waitForTimeout(450);
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot("history-timeline-year-1920x1080.png", { animations: "disabled", maxDiffPixelRatio: 0.02 });

    const rows = page.locator(".hs-row");
    const firstKey = (await rows.nth(0).locator(".hs-row__key").textContent())!.trim();
    const secondKey = (await rows.nth(1).locator(".hs-row__key").textContent())!.trim();
    await rows.nth(0).click();
    const dialog = page.getByRole("dialog", { name: `Ticket ${firstKey}` });
    await dialog.waitFor();
    await dialog.locator(".anchor").waitFor();
    await page.keyboard.press("j");
    await expect(page.getByRole("dialog", { name: `Ticket ${secondKey}` })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // "/" focuses History's own tabs (the hidden standup screen's come first in the DOM)
    await page.keyboard.press("/");
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".hs-screen .sf-tabs") !== null)).toBe(true);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Mode: History/ }).click();
    await expect(page.getByRole("option", { name: /Sync up/ })).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(page.locator(".hs-screen .sf-header")).toHaveScreenshot("history-mode-menu-1920x1080.png", { animations: "disabled", maxDiffPixelRatio: 0.02 });
    await page.getByRole("option", { name: /Sync up/ }).click();
    await expect(page.locator(".sf-screen .person-name")).toHaveText(/Iris/);
  });

  test("Save PNG draws the whole Timeline, every row, with the name and counts, and saves it", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    await openHistory(page);
    await page.keyboard.press("y");
    await page.waitForTimeout(450);
    const rows = await page.locator(".hs-row").count();
    await page.getByRole("button", { name: /Save PNG/ }).click();
    await expect(page.locator(".toast")).toContainText("Saved to Downloads: Iris Calloway – Year, 24 Nov 2025 – 23 Nov 2026.png");
    const png = await page.evaluate(() => {
      const calls = (window as unknown as { __CUISLE_MOCK_CALLS__: { method: string; args: unknown[] }[] }).__CUISLE_MOCK_CALLS__;
      return calls.filter((c) => c.method === "history.saveImage").at(-1)!.args[1] as string;
    });
    const dims = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      return { w: img.naturalWidth, h: img.naturalHeight };
    }, png);
    // 2× pixels; every row (30px) and group heading fits, far beyond the window's 1080px
    expect(dims.w).toBeGreaterThanOrEqual(2 * 1100);
    expect(dims.h).toBeGreaterThan(2 * rows * 30);
    if (process.env.HISTORY_PNG_OUT) (await import("node:fs")).writeFileSync(process.env.HISTORY_PNG_OUT, Buffer.from(png, "base64"));
  });

  test("the View toggle never searches; a period change searches once", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    await openHistory(page);
    const fetches = () =>
      page.evaluate(
        () =>
          ((window as unknown as { __CUISLE_MOCK_CALLS__?: { method: string }[] }).__CUISLE_MOCK_CALLS__ ?? []).filter((c) => c.method === "history.fetch")
            .length,
      );
    const before = await fetches();
    await page.keyboard.press("v");
    await page.keyboard.press("v");
    await page.waitForTimeout(500);
    expect(await fetches()).toBe(before);
    await page.keyboard.press("q");
    await page.waitForTimeout(500);
    expect(await fetches()).toBe(before + 1);
  });
});

const STYLES: [string, MockHooks | undefined][] = [
  ["cuisle", undefined],
  ["jira", JIRA_STYLE],
  ["cuisle large text", { settings: { text_size: "large" } }],
];
for (const [style, hooks] of STYLES) {
  for (const [w, h] of [[1920, 1080], [1800, 1190], [1440, 900], [1280, 720], [1024, 640]] as const) {
    test(`${style} ${w}x${h}: every period in both views never scrolls sideways or scrolls the window`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: w, height: h });
      await seed(page, NOW_1421, hooks);
      await stubMedia(page);
      await openApp(page);
      await openHistory(page);
      for (const p of ["w", "m", "q", "y"]) {
        await page.keyboard.press(p);
        await page.waitForTimeout(150);
        for (const view of ["timeline", "journal"]) {
          if ((await page.locator(view === "timeline" ? ".hs-timeline" : ".hs-journal").count()) === 0) await page.keyboard.press("v");
          await page.locator(view === "timeline" ? ".hs-timeline" : ".hs-journal").waitFor();
          expect(await layoutProblems(page), `${p} ${view}`).toEqual([]);
        }
      }
    });
  }
}

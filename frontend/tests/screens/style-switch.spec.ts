import { test, expect, type Page } from "@playwright/test";
import { NOW_1421, TIMEZONE, openApp, seed, stubMedia } from "../ticketHelpers";

// Style switching at runtime (ux-spec §9.4 Display → Style, §15 palette Style ›): the look changes at once and is
// autosaved, the faces change, and the re-estimated widths (state/fontMetrics) keep every screen from scrolling sideways.

test.use({ timezoneId: TIMEZONE, viewport: { width: 1280, height: 720 } });

async function sideways(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.scrollingElement as HTMLElement;
    if (root.scrollWidth > root.clientWidth + 1) out.push(`page sw=${root.scrollWidth}`);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const ox = getComputedStyle(el).overflowX;
      if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1) out.push(String(el.className));
    }
    // the header's right cluster stays inside the window
    const cfg = document.querySelector<HTMLElement>("header.sf-header button.sf-header__configure");
    if (cfg && cfg.getBoundingClientRect().right > window.innerWidth) out.push("configure button outside the window");
    return out;
  });
}

const styleSaves = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { __CUISLE_MOCK_CALLS__?: { method: string; args: unknown[] }[] }).__CUISLE_MOCK_CALLS__ ?? [])
      .filter((c) => c.method === "app.setAppSetting" && c.args[0] === "style")
      .map((c) => c.args[1]),
  );

test("Configure → Display → Style switches Cuisle ⇄ Jira at once, autosaves, and nothing scrolls sideways", async ({ page }) => {
  await seed(page, NOW_1421);
  await stubMedia(page);
  await openApp(page);
  await expect(page.locator("html")).toHaveAttribute("data-style", "cuisle");

  await page.keyboard.press(",");
  await page.locator(".cfg-screen").waitFor();
  const style = page.getByRole("radiogroup", { name: "Style" });
  await style.getByRole("radio", { name: "Jira" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-style", "jira");
  await expect(style.getByRole("radio", { name: "Jira" })).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^"?Inter/);
  await expect.poll(() => styleSaves(page)).toEqual(["jira"]);
  expect(await sideways(page)).toEqual([]);

  await page.getByRole("button", { name: "Done" }).click();
  await page.locator(".sf-screen .ticket-key").first().waitFor();
  expect(await sideways(page)).toEqual([]);
  await page.keyboard.press("b");
  await page.locator(".board-row-key").first().waitFor();
  expect(await sideways(page)).toEqual([]);

  await page.keyboard.press(",");
  await page.locator(".cfg-screen").waitFor();
  await page.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Cuisle" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-style", "cuisle");
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/IBM Plex Sans Condensed/);
  await expect.poll(() => styleSaves(page)).toEqual(["jira", "cuisle"]);
});

test("the palette's Style › Jira switches the look", async ({ page }) => {
  await seed(page, NOW_1421);
  await stubMedia(page);
  await openApp(page);
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox").last();
  await input.fill(">style");
  await page.keyboard.press("Enter"); // into Style ›
  await input.fill("jira");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-style", "jira");
  await expect.poll(() => styleSaves(page)).toEqual(["jira"]);
  expect(await sideways(page)).toEqual([]);
});

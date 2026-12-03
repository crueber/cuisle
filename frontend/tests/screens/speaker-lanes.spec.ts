import { test, expect, type Page } from "@playwright/test";
import { JIRA_STYLE, NOW_1421, TIMEZONE, openApp, seed, stubMedia, type MockHooks } from "../ticketHelpers";

// Lanes a person sees in full (ux-spec §5.3, §5.4, §9.4 Speakers): Configure › Speakers toggles a working lane for a
// speaker; their person view then adds everyone's tickets in that lane after their own, each tagged with its assignee,
// the title says "all of QA", and the rail counts every active row shown. The setting autosaves and needs no sync.
// The layout rule (nothing scrolls sideways) is checked with every lane on, plus two 40-character lane names, at
// three sizes in both styles and in Large text (the title row stays on one line); run it in WebKit too (task e2e:webkit), the app's real engine.

test.use({ timezoneId: TIMEZONE });

async function openSpeakers(page: Page): Promise<void> {
  await page.keyboard.press(",");
  await page.locator(".cfg-screen").waitFor();
  await page.locator("#sec-speakers .speakers-list").waitFor();
}

async function backToStandup(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await page.locator(".sf-screen .ticket-key").first().waitFor();
}

const lanesOf = (page: Page, name: string) => page.getByRole("group", { name: `Lanes ${name} sees in full` });

const laneSaves = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { __CUISLE_MOCK_CALLS__?: { method: string; args: unknown[] }[] }).__CUISLE_MOCK_CALLS__ ?? [])
      .filter((c) => c.method === "config.setSpeakerLanes")
      .map((c) => c.args.slice(1)),
  );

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
    // the title row's counts stay inside the window (they ellipsize rather than push the legend out)
    const counts = document.querySelector<HTMLElement>(".person-counts");
    if (counts && counts.getBoundingClientRect().right > window.innerWidth) out.push("person counts outside the window");
    // and the fixed-height title row never wraps onto the axis row
    const title = document.querySelector<HTMLElement>(".person-title");
    if (title && title.scrollHeight > title.clientHeight + 1) out.push(`person title wraps: sh=${title.scrollHeight} ch=${title.clientHeight}`);
    return out;
  });
}

test.describe("lanes seen in full", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("Configure › Speakers adds everyone's QA tickets to Iris's person view, tagged", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    const rail = page.locator(".sf-rail");
    const irisCount = Number(await rail.getByRole("button", { name: /^Iris/ }).locator(".sf-rail__count").textContent());
    const ownQa = await page.getByRole("group", { name: "QA" }).locator(".ticket-row").count();

    await openSpeakers(page);
    const qa = lanesOf(page, "Iris Calloway").getByRole("button", { name: "QA" });
    await qa.click();
    await expect(qa).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => laneSaves(page)).toEqual([[expect.any(String), ["qa"]]]);
    await page.mouse.move(0, 0); // no hover highlight in the baseline
    await expect(page.locator("#sec-speakers")).toHaveScreenshot("configure-speaker-lanes.png", { animations: "disabled", maxDiffPixelRatio: 0.02 });

    await backToStandup(page);
    const group = page.getByRole("group", { name: "QA" });
    const rows = group.locator(".ticket-row");
    const total = await rows.count();
    expect(total).toBeGreaterThan(ownQa);
    // own rows first (untagged), then everyone else's (tagged)
    const tagged = await rows.evaluateAll((els) => els.map((el) => el.querySelector(".ticket-owner") !== null));
    expect(tagged.slice(0, ownQa).every((t) => !t)).toBe(true);
    expect(tagged.slice(ownQa).every((t) => t)).toBe(true);
    await expect(page.locator(".person-counts")).toContainText("all of QA");
    const shown = Number(await rail.getByRole("button", { name: /^Iris/ }).locator(".sf-rail__count").textContent());
    expect(shown).toBe(irisCount + (total - ownQa));
    expect(await sidewaysScrollers(page)).toEqual([]);
    await page.mouse.move(0, 0);
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveScreenshot("person-speaker-lanes.png", { animations: "disabled", maxDiffPixelRatio: 0.02 });

    // The modal's J/K follow the screen: from the last own QA row, J opens the first tagged one.
    const lastOwn = (await rows.nth(ownQa - 1).locator(".ticket-key").textContent())!.trim();
    const firstOther = (await rows.nth(ownQa).locator(".ticket-key").textContent())!.trim();
    await rows.nth(ownQa - 1).click();
    const first = page.getByRole("dialog", { name: `Ticket ${lastOwn}` });
    await first.waitFor();
    await first.locator(".anchor").waitFor();
    await page.keyboard.press("j");
    await expect(page.getByRole("dialog", { name: `Ticket ${firstOther}` })).toBeVisible();
  });
});

const STYLES: [string, MockHooks | undefined][] = [
  ["cuisle", undefined],
  ["jira", JIRA_STYLE],
  ["cuisle large text", { settings: { text_size: "large" } }],
];
for (const [style, hooks] of STYLES) {
  for (const [w, h] of [[1920, 1080], [1280, 720], [1024, 640]] as const) {
    test(`${style} ${w}x${h}: every lane seen in full, with long lane names, never scrolls sideways`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: w, height: h });
      await seed(page, NOW_1421, hooks);
      await stubMedia(page);
      await openApp(page);
      await page.keyboard.press(",");
      await page.locator(".cfg-screen").waitFor();
      for (const [column, name] of [["Review", "Peer review with a very long lane namexx"], ["QA", "Acceptance testing by the product owner"]] as const) {
        const box = page.getByRole("combobox", { name: `Lane for ${column}` });
        await box.click();
        await box.press("ControlOrMeta+a");
        await page.keyboard.type(name);
        await expect(page.getByRole("option", { name: `Create lane “${name}”` })).toBeVisible();
        await box.press("Enter");
        await expect(box).toHaveValue(name);
      }
      const toggles = lanesOf(page, "Iris Calloway").getByRole("button");
      const n = await toggles.count();
      for (let i = 0; i < n; i++) await toggles.nth(i).click();
      await expect(lanesOf(page, "Iris Calloway").locator('[aria-pressed="false"]')).toHaveCount(0);
      await page.waitForLoadState("networkidle");
      expect(await sidewaysScrollers(page)).toEqual([]);

      await backToStandup(page);
      await expect(page.locator(".person-counts")).toContainText(/all of \d+ lanes/);
      expect(await sidewaysScrollers(page)).toEqual([]);
      await page.keyboard.press("b");
      await page.locator(".board-row-key").first().waitFor();
      expect(await sidewaysScrollers(page)).toEqual([]);
    });
  }
}

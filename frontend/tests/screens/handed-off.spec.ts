import { test, expect, type Page } from "@playwright/test";
import { JIRA_STYLE, NOW_1421, TIMEZONE, openApp, seed, stubMedia, type MockHooks } from "../ticketHelpers";

// The person view's Handed off group (ux-spec §5.1, §5.3): active tickets the person held and passed on, after their working lanes and before Done, each tagged with who has it now ("··" when nobody).
// In the mock, Noor handed MOB-1509 to Silas and MOB-1622 to Jonas; Wren dropped MOB-1647 (now unassigned).
// The title counts the group apart from the person's own work, and the rail count stays their own. Nothing scrolls
// sideways at three sizes in both styles; run it in WebKit too (task e2e:webkit), the app's real engine.

test.use({ timezoneId: TIMEZONE });

async function openPerson(page: Page, first: string, hooks?: MockHooks): Promise<void> {
  await seed(page, NOW_1421, hooks);
  await stubMedia(page);
  await openApp(page);
  await page.locator(`.sf-rail [data-speaker="${first.toLowerCase()}"]`).click(); // the compact rail shows initials
  await expect(page.locator(".person-name")).toContainText(first);
}

const groupNames = (page: Page) => page.locator(".person-group").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));

async function sidewaysScrollers(page: Page): Promise<string[]> {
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
    const title = document.querySelector<HTMLElement>(".person-title");
    if (title && title.scrollHeight > title.clientHeight + 1) out.push(`person title wraps: sh=${title.scrollHeight} ch=${title.clientHeight}`);
    return out;
  });
}

test.describe("Handed off", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("Noor's view lists what she handed on after her working lanes, tagged with who has it now", async ({ page }) => {
    await openPerson(page, "Noor");
    const names = await groupNames(page);
    expect(names.indexOf("Handed off")).toBeGreaterThan(-1);
    expect(names.at(-1)).toBe("Done");
    expect(names.indexOf("Handed off")).toBe(names.length - 2);
    const group = page.getByRole("group", { name: "Handed off" });
    const keys = await group.locator(".ticket-key").allTextContents();
    expect([...keys].sort()).toEqual(["MOB-1509", "MOB-1622"]);
    const holders = await group.locator(".ticket-owner").evaluateAll((els) => els.map((el) => el.getAttribute("title")!.split(" ")[0]));
    expect(holders.sort()).toEqual(["Jonas", "Silas"]);
    await expect(page.locator(".person-counts")).toHaveText(/^4 active · 2 handed off · \d+ done$/);
    // the rail still counts Noor's own work
    await expect(page.locator(".sf-rail").getByRole("button", { name: /^Noor/ }).locator(".sf-rail__count")).toHaveText("4");
  });

  test("an unassigned hand-off is tagged ·· and opens the ticket", async ({ page }) => {
    await openPerson(page, "Wren");
    const row = page.getByRole("group", { name: "Handed off" }).locator(".ticket-row", { hasText: "MOB-1647" });
    await expect(row.locator(".ticket-owner")).toHaveAttribute("title", "Unassigned");
    await row.click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("J steps from Noor's last To Do row into the Handed off group in the ticket modal", async ({ page }) => {
    await openPerson(page, "Noor");
    const lastOwn = (await page.getByRole("group", { name: "To Do" }).locator(".ticket-key").allTextContents()).at(-1)!;
    const firstHanded = (await page.getByRole("group", { name: "Handed off" }).locator(".ticket-key").allTextContents())[0]!;
    await page.getByRole("group", { name: "To Do" }).locator(".ticket-row", { hasText: lastOwn }).click();
    const first = page.getByRole("dialog", { name: `Ticket ${lastOwn}` });
    await first.waitFor();
    await first.locator(".anchor").waitFor();
    await page.keyboard.press("j");
    await expect(page.getByRole("dialog", { name: `Ticket ${firstHanded}` })).toBeVisible();
  });

  test("someone who handed nothing on has no Handed off group", async ({ page }) => {
    await openPerson(page, "Iris");
    expect(await groupNames(page)).not.toContain("Handed off");
    await expect(page.locator(".person-counts")).not.toContainText("handed off");
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`Noor's Handed off group, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openPerson(page, "Noor", { settings: { theme } });
    await page.mouse.move(0, 0);
    await expect(page.locator(".person-view")).toHaveScreenshot(`person-handed-off-${theme}.png`, { animations: "disabled", maxDiffPixelRatio: 0.02 });
  });
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
  { width: 1024, height: 640 },
]) {
  for (const [style, hooks] of [["Cuisle", undefined], ["Jira", JIRA_STYLE]] as const) {
    test(`nothing scrolls sideways with a Handed off group, ${size.width}x${size.height}, ${style} style`, async ({ page }) => {
      await page.setViewportSize(size);
      await openPerson(page, "Noor", hooks);
      await expect(page.getByRole("group", { name: "Handed off" })).toBeVisible();
      expect(await sidewaysScrollers(page)).toEqual([]);
    });
  }
}

import { test, expect, type Page } from "@playwright/test";
import { NOW_1421, TIMEZONE, openApp, seed, stubMedia } from "../ticketHelpers";

// The last shuffle time under Speaking order (ux-spec §2.2, migration 0013): with Reshuffle daily on the full rail reads
// "Dec 14th, 02:11p" (local, 12-hour; "Last shuffled" in the tooltip and for screen readers); off, or in the compact
// rail, there is no such line. Run it in WebKit too (task e2e:webkit): the time must not be cut off.

test.use({ timezoneId: TIMEZONE });

const line = (page: Page) => page.locator(".sf-rail__shuffled");

async function setReshuffle(page: Page, on: boolean): Promise<void> {
  await page.keyboard.press(",");
  await page.locator(".cfg-screen").waitFor();
  const toggle = page.locator("#speakers-reshuffle-daily");
  if ((await toggle.isChecked()) !== on) await toggle.click();
  await expect(toggle).toBeChecked({ checked: on });
  await page.keyboard.press("Escape");
  await page.locator(".sf-screen .ticket-key").first().waitFor();
}

test.describe("full rail", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("Reshuffle daily on shows when the order was shuffled; off hides it", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    await expect(line(page)).toHaveCount(0);

    await setReshuffle(page, true);
    const want = new Date(NOW_1421).toLocaleString("en-US", { timeZone: TIMEZONE, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
    const m = /^(\w{3}) (\d+), (\d{2}):(\d{2}) ([AP])M$/.exec(want)!;
    await expect(line(page)).toHaveText(new RegExp(`^Last shuffled ${m[1]} ${m[2]}(st|nd|rd|th), ${m[3]}:${m[4]}${m[5]!.toLowerCase()}$`));
    // right under the caps, inside the rail
    expect(await line(page).evaluate((el) => el.previousElementSibling?.textContent)).toBe("Speaking order");
    const rail = (await page.locator(".sf-rail").boundingBox())!;
    const box = (await line(page).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(rail.x + rail.width + 0.5);
    expect(await line(page).evaluate((el) => el.scrollWidth <= el.clientWidth), "the time is cut off").toBe(true);
    await page.mouse.move(0, 0);
    await expect(page.locator(".sf-rail")).toHaveScreenshot("rail-shuffled.png", { animations: "disabled", maxDiffPixelRatio: 0.02 });

    await setReshuffle(page, false);
    await expect(line(page)).toHaveCount(0);
  });
});

test.describe("compact rail", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("shows no shuffle line", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    await setReshuffle(page, true);
    await expect(line(page)).toHaveCount(0);
  });
});

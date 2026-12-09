import { test, expect, type Page } from "@playwright/test";
import { NOW_1421, TIMEZONE, openApp, seed, stubMedia, type MockHooks } from "../ticketHelpers";

// Dragging people in the Sync up rail to change the speaking order (ux-spec §2.2), with a real mouse: the full rail
// (names) and the compact rail (initials), a short press still selects, ⌥↑ / ⌥↓ move the person on screen, and nothing
// scrolls while dragging (the dragged button rides on a transform). Run it in WebKit too (task e2e:webkit), the app's
// real engine.

test.use({ timezoneId: TIMEZONE });

const order = (page: Page) => page.locator(".sf-rail [data-speaker]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.speaker!));

const saves = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { __CUISLE_MOCK_CALLS__?: { method: string; args: unknown[] }[] }).__CUISLE_MOCK_CALLS__ ?? [])
      .filter((c) => c.method === "config.setSpeakingOrder")
      .map((c) => c.args[1]),
  );

/** Presses on one rail person, drags in small steps to the middle of `to` plus dy, checks the page mid-drag, drops. */
async function drag(page: Page, from: string, to: string, dy: number): Promise<void> {
  const a = (await page.locator(`.sf-rail [data-speaker="${from}"]`).boundingBox())!;
  const b = (await page.locator(`.sf-rail [data-speaker="${to}"]`).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + dy, { steps: 8 });
  const still = await page.evaluate(() => {
    const root = document.scrollingElement as HTMLElement;
    return root.scrollWidth <= root.clientWidth + 1 && root.scrollHeight <= root.clientHeight + 1;
  });
  expect(still, "the window scrolled while dragging").toBe(true);
  await page.mouse.up();
}

for (const size of [
  { name: "full rail", width: 1920, height: 1080 },
  { name: "compact rail", width: 1280, height: 800 },
]) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("dragging the first person below the third reorders the rail and saves, without selecting", async ({ page }) => {
      await seed(page, NOW_1421);
      await stubMedia(page);
      await openApp(page);
      const before = await order(page);
      expect(before.length).toBeGreaterThanOrEqual(3);
      const pressed = () => page.locator('.sf-rail [aria-pressed="true"]').evaluateAll((els) => els.map((el) => el.getAttribute("title") ?? el.textContent));
      const selected = await pressed();
      await drag(page, before[0]!, before[2]!, 10);
      const want = [before[1]!, before[2]!, before[0]!, ...before.slice(3)];
      await expect.poll(() => order(page)).toEqual(want);
      await expect.poll(() => saves(page)).toEqual([want]);
      expect(await pressed()).toEqual(selected); // the drop is not a click
      await expect(page.locator(`.sf-rail [data-speaker="${before[0]}"]`)).toHaveAttribute("style", /^$|^(?!.*translate)/);
    });
  });
}

test.describe("keyboard and clicks", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("a click still selects; ⌥↑ moves the person on screen up one place", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    const before = await order(page);
    await page.locator(`.sf-rail [data-speaker="${before[1]}"]`).click();
    await expect(page.locator(`.sf-rail [data-speaker="${before[1]}"]`)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Alt+ArrowUp");
    await expect.poll(() => order(page)).toEqual([before[1]!, before[0]!, ...before.slice(2)]);
    await expect(page.locator(`.sf-rail [data-speaker="${before[1]}"]`)).toHaveAttribute("aria-pressed", "true");
    expect(await saves(page)).toEqual([[before[1]!, before[0]!, ...before.slice(2)]]);
  });
});

test.describe("zoomed", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("at 150 % the dragged button stays under the pointer and the drop lands where it shows", async ({ page }) => {
    await seed(page, NOW_1421);
    await stubMedia(page);
    await openApp(page);
    for (let i = 0; i < 3; i++) await page.keyboard.press("+"); // 110, 125, 150 %
    await expect(page.locator(".sf-body")).toHaveAttribute("style", /--zoom:\s*1\.5/);
    const before = await order(page);
    const a = (await page.locator(`.sf-rail [data-speaker="${before[0]}"]`).boundingBox())!;
    const c = (await page.locator(`.sf-rail [data-speaker="${before[2]}"]`).boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    const y = c.y + c.height / 2 + 10;
    await page.mouse.move(a.x + a.width / 2, y, { steps: 8 });
    const moved = (await page.locator(`.sf-rail [data-speaker="${before[0]}"]`).boundingBox())!;
    expect(Math.abs(moved.y + moved.height / 2 - y)).toBeLessThan(3); // it moved exactly as far as the pointer
    await page.mouse.up();
    await expect.poll(() => order(page)).toEqual([before[1]!, before[2]!, before[0]!, ...before.slice(3)]);
  });
});

// What a drag looks like mid-way: the lifted button and the drop line, full and compact rails, light and dark.
for (const look of [
  { name: "full", width: 1920, height: 1080, hooks: undefined as MockHooks | undefined },
  { name: "full-dark", width: 1920, height: 1080, hooks: { settings: { theme: "dark" } } },
  { name: "compact", width: 1280, height: 800, hooks: undefined },
]) {
  test.describe(`mid-drag ${look.name}`, () => {
    test.use({ viewport: { width: look.width, height: look.height } });

    test("the lifted button and the drop line", async ({ page }) => {
      await seed(page, NOW_1421, look.hooks);
      await stubMedia(page);
      await openApp(page);
      const before = await order(page);
      const a = (await page.locator(`.sf-rail [data-speaker="${before[0]}"]`).boundingBox())!;
      const c = (await page.locator(`.sf-rail [data-speaker="${before[2]}"]`).boundingBox())!;
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + a.width / 2, c.y + c.height / 2 + 6, { steps: 8 });
      await expect(page.locator(".sf-rail")).toHaveScreenshot(`rail-drag-${look.name}.png`, { animations: "disabled", maxDiffPixelRatio: 0.02 });
      await page.mouse.up();
    });
  });
}

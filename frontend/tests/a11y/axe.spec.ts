import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { waitForStandupScreen } from "../perf/measure";

const BOOT_FIXTURE = fileURLToPath(new URL("../../src/api/fixtures/app.json", import.meta.url));

// testing §5 and ux-spec §10: zero axe violations on the person view, the whole board, History (ux-spec §17), Configure
// (all sections expanded) and Connect, in both themes and both styles. Rules are not disabled or filtered: axe runs with its defaults.

const AXE_PATH = fileURLToPath(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url));

type Theme = "light" | "dark";
type Style = "cuisle" | "jira";
// Every theme in both styles (ux-spec §9.4 Style): the label carries the style only for Jira, so Cuisle names stay put.
const THEMES: readonly (readonly [Theme, Style, string])[] = [
  ["light", "cuisle", "light"],
  ["dark", "cuisle", "dark"],
  ["light", "jira", "Jira light"],
  ["dark", "jira", "Jira dark"],
];

interface AxeNode {
  target: string[];
}
interface AxeViolation {
  id: string;
  impact?: string | null;
  help: string;
  nodes: AxeNode[];
}
interface AxeWindow {
  axe: { run: (context?: unknown, options?: unknown) => Promise<{ violations: AxeViolation[] }> };
}

async function setTheme(page: Page, [theme, style]: readonly [Theme, Style, string]): Promise<void> {
  await page.evaluate(([t, st]) => {
    document.documentElement.dataset.theme = t;
    document.documentElement.dataset.style = st;
  }, [theme, style] as const);
  if (style === "jira") await page.evaluate(() => document.fonts.ready);
  // Let the theme apply and the layout settle before scanning.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
}

async function scanAndExpect(page: Page, label: string): Promise<void> {
  await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () => {
    const result = await (window as unknown as AxeWindow).axe.run();
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? null,
      help: v.help,
      nodes: v.nodes.map((n) => n.target.join(" ")),
    }));
  });
  const report = violations.map(
    (v) => `${v.id} (${v.impact ?? "n/a"}): ${v.help}\n    ${v.nodes.join("\n    ")}`,
  );
  expect(violations, `${label}: axe violations\n${report.join("\n")}`).toEqual([]);
}

for (const theme of THEMES) {
  test.describe(`axe, ${theme[2]} theme`, () => {
    test("person view", async ({ page }) => {
      await waitForStandupScreen(page);
      await setTheme(page, theme);
      await scanAndExpect(page, `person view (${theme[2]})`);
    });

    test("whole board", async ({ page }) => {
      await waitForStandupScreen(page);
      await page.keyboard.press("b");
      await expect(page.locator(".sf-screen").first()).toBeVisible();
      await setTheme(page, theme);
      await scanAndExpect(page, `whole board (${theme[2]})`);
    });

    test("whole board grouped by status", async ({ page }) => {
      await waitForStandupScreen(page);
      await page.keyboard.press("b");
      await page.keyboard.press("g");
      await expect(page.locator(".board-sec").first()).toBeVisible();
      await setTheme(page, theme);
      await scanAndExpect(page, `whole board by status (${theme[2]})`);
    });

    // F15: zoomed screens (ux-spec §16) with the toast showing, the control ink-filled and the layout reflowed.
    for (const z of ["+++", "---"]) {
      const label = z === "+++" ? "zoomed in (150%)" : "zoomed out (80%)";
      test(`person view, ${label}`, async ({ page }) => {
        await waitForStandupScreen(page);
        for (const k of z) await page.keyboard.press(k === "+" ? "=" : "-");
        await expect(page.locator(".zoom-toast")).toBeVisible();
        await setTheme(page, theme);
        await scanAndExpect(page, `person view ${label} (${theme[2]})`);
      });

      test(`whole board, ${label}`, async ({ page }) => {
        await waitForStandupScreen(page);
        await page.keyboard.press("b");
        for (const k of z) await page.keyboard.press(k === "+" ? "=" : "-");
        await expect(page.locator(".zoom-toast")).toBeVisible();
        await setTheme(page, theme);
        await scanAndExpect(page, `whole board ${label} (${theme[2]})`);
      });
    }

    // History mode (ux-spec §17): the Timeline (with hand-offs hatched, a year) and the Journal, and the open mode menu.
    test("history, timeline and journal", async ({ page }) => {
      await waitForStandupScreen(page);
      await page.keyboard.press("h");
      await page.locator(".hs-row").first().waitFor();
      await page.keyboard.press("y");
      await page.waitForTimeout(450);
      await setTheme(page, theme);
      await scanAndExpect(page, `history timeline (${theme[2]})`);
      await page.keyboard.press("v");
      await page.locator(".hs-card").first().waitFor();
      await scanAndExpect(page, `history journal (${theme[2]})`);
      await page.getByRole("button", { name: /^Mode: History/ }).last().click();
      await page.getByRole("option", { name: /Sync up/ }).waitFor();
      await scanAndExpect(page, `mode menu (${theme[2]})`);
    });

    test("configure, all sections expanded", async ({ page }) => {
      await waitForStandupScreen(page);
      await page.keyboard.press(",");
      // Every section is wrapped in .cfg-anchor (ConfigureScreen ORDER: 11 sections). All must be mounted.
      const anchors = page.locator(".cfg-anchor");
      await expect(anchors.first()).toBeVisible();
      await page.locator('.cfg-grid[data-balanced="true"]').waitFor(); // columns balanced (sections remount once)
      await page.evaluate(() => {
        document.querySelectorAll<HTMLDetailsElement>("details").forEach((d) => {
          d.open = true;
        });
      });
      await page.waitForTimeout(400); // a big height change may rebalance the columns once (ConfigureScreen); let it settle
      const count = await anchors.count();
      expect(count, "all eleven configure sections are mounted").toBe(11);
      for (let i = 0; i < count; i++) {
        await anchors.nth(i).scrollIntoViewIfNeeded();
      }
      await setTheme(page, theme);
      await scanAndExpect(page, `configure (${theme[2]}), ${count} sections`);
    });

    test("connect", async ({ page }) => {
      // First-run route (route.ts initialRoute): no standups and connection "missing" opens Connect. The boot object
      // is seeded from the mock fixture via window.__CUISLE_BOOT__ (main.tsx prefers it), so no src change is needed.
      const boot = JSON.parse(readFileSync(BOOT_FIXTURE, "utf8")) as Record<string, unknown> & {
        connection: Record<string, unknown>;
      };
      boot.standups = [];
      boot.sync = [];
      delete boot.view;
      boot.connection = { ...boot.connection, state: "missing" };
      await page.addInitScript((b) => {
        (window as unknown as { __CUISLE_BOOT__: unknown }).__CUISLE_BOOT__ = b;
      }, boot);
      await page.goto("/");
      await expect(page.locator(".connect-wordmark")).toBeVisible();
      await setTheme(page, theme);
      await scanAndExpect(page, `connect (${theme[2]})`);
    });
  });
}

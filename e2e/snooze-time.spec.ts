import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const origin = "https://rss-snooze-time.test/";
let html = "";
const diagnostics = new WeakMap<Page, string[]>();

test.beforeAll(async () => {
  const root = resolve(import.meta.dirname, "..");
  const sourceCss = await readFile(resolve(root, "app/globals.css"), "utf8");
  const [{ outputFiles }, css] = await Promise.all([
    build({
      absWorkingDir: root,
      entryPoints: [resolve(root, "e2e/fixtures/snooze-time.tsx")],
      bundle: true,
      write: false,
      format: "iife",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"test"' },
    }),
    postcss([tailwind({ base: root })]).process(sourceCss, {
      from: resolve(root, "app/globals.css"),
    }),
  ]);
  html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><style>${css.css}</style><style>body{margin:0;font-family:system-ui}</style><div id="root"></div><script>${outputFiles![0].text.replaceAll("</script", "<\\/script")}</script></html>`;
});

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  diagnostics.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.url() === origin && request.method() === "GET" && request.isNavigationRequest()) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
      return;
    }
    errors.push(`unexpected ${request.method()} ${request.resourceType()}`);
    await route.abort();
  });
});

test.afterEach(({ page }) => expect(diagnostics.get(page)).toEqual([]));

async function open(page: Page, time: string) {
  await page.clock.install({ time: new Date(time) });
  await page.goto(origin);
  const opener = page.getByRole("button", { name: "スヌーズを開く" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "スヌーズ" });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  return {
    opener,
    dialog,
    date: dialog.getByLabel("カスタム日時"),
    confirm: dialog.getByRole("button", { name: "この日時までスヌーズ" }),
    result: page.getByLabel("選択された時刻"),
  };
}

for (const width of [390, 1280]) {
  test.describe(`${width}px New York snooze time`, () => {
    test.use({ timezoneId: "America/New_York", viewport: { width, height: 850 } });

    test("spring clock gap is refused without sending any selection", async ({ page }) => {
      const { date, confirm, result, dialog, opener } = await open(page, "2026-03-07T12:00:00Z");
      await date.fill("2026-03-08T02:30");
      await expect(confirm).toBeDisabled();
      await expect(dialog.getByRole("alert")).toContainText("存在しないローカル日時");
      await expect(result).toHaveText("null");
      await date.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });

    for (const [label, utc] of [
      ["1回目 (UTC−04:00)", "2026-11-01T05:30:00Z"],
      ["2回目 (UTC−05:00)", "2026-11-01T06:30:00Z"],
    ]) {
      test(`fall clock fold saves ${label} explicitly`, async ({ page }) => {
        const { date, confirm, result, dialog, opener } = await open(page, "2026-10-31T12:00:00Z");
        await date.fill("2026-11-01T01:30");
        await expect(confirm).toBeDisabled();
        const occurrence = dialog.getByLabel("同じ日時のどちらを使用するか");
        await expect(occurrence.getByRole("option")).toHaveCount(3);
        await occurrence.selectOption({ label });
        await expect(confirm).toBeEnabled();
        await page.clock.runFor(1000);
        await confirm.click();
        await expect(dialog).toHaveCount(0);
        await expect(result).toHaveText(JSON.stringify({ untilMs: Date.parse(utc) }));
        await expect(opener).toBeFocused();
      });
    }

    test("a deadline that expires while open cannot be sent", async ({ page }) => {
      const { date, confirm, result, dialog } = await open(page, "2026-10-31T12:00:00Z");
      await date.fill("2026-10-31T08:01");
      await expect(confirm).toBeEnabled();
      await page.clock.runFor(61_000);
      await confirm.click();
      await expect(
        dialog.getByRole("alert").filter({ hasText: "指定した日時を過ぎました" }),
      ).toBeVisible();
      await expect(result).toHaveText("null");
    });
  });

  test.describe(`${width}px Tokyo snooze time`, () => {
    test.use({ timezoneId: "Asia/Tokyo", viewport: { width, height: 850 } });
    test("normal custom datetime is absolute; relative preset remains a duration", async ({
      page,
    }) => {
      const { date, confirm, result, dialog, opener } = await open(page, "2026-10-31T12:00:00Z");
      await date.fill("2026-10-31T22:30");
      await expect(confirm).toBeEnabled();
      await page.clock.runFor(1000);
      await confirm.click();
      await expect(result).toHaveText(
        JSON.stringify({ untilMs: Date.parse("2026-10-31T13:30:00Z") }),
      );
      await opener.click();
      await dialog.getByRole("button", { name: /1時間後/ }).click();
      await expect(result).toHaveText("3600000");
    });
  });
}

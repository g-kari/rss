import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";

const fixtureUrl = "https://rss-pagination-cooldown.test/";
let html = "";

test.beforeAll(async () => {
  const root = resolve(import.meta.dirname, "..");
  const { outputFiles } = await build({
    stdin: {
      resolveDir: root,
      sourcefile: "synthetic-pagination.tsx",
      loader: "tsx",
      contents: `
        import { useState } from "react";
        import { createRoot } from "react-dom/client";
        import { makeArticle } from "./e2e/helpers/article";
        import { useArticlePagination } from "./src/hooks/useArticlePagination";

        // Preserve native Chromium intersection detection; expose delivered
        // transitions so tests do not depend on host timing or arbitrary waits.
        const NativeObserver = window.IntersectionObserver;
        const entries = [];
        window.paginationEntries = entries;
        window.IntersectionObserver = class extends NativeObserver {
          constructor(callback, options) {
            super((records, observer) => {
              for (const record of records) entries.push(record.isIntersecting);
              callback(records, observer);
            }, options);
          }
        };
        const articles = Array.from({ length: 12 }, (_, index) =>
          makeArticle({ id: String(index), title: "記事 " + index })
        );
        function Fixture() {
          const [page, setPage] = useState(1);
          const { visible, hasMore, sentinelRef } = useArticlePagination(articles, page, setPage, 2);
          return <div role="feed" style={{ height: 160, overflowY: "auto", overflowAnchor: "none" }}>
            {visible.map(article => <article key={article.id} style={{ height: 120 }}>{article.title}</article>)}
            {hasMore && <div ref={sentinelRef} style={{ height: 20 }} aria-hidden="true" />}
          </div>;
        }
        createRoot(document.getElementById("root")).render(<Fixture />);
      `,
    },
    bundle: true,
    write: false,
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
  });
  html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><div id="root"></div><script>${outputFiles![0].text.replaceAll("</script", "<\\/script")}</script></html>`;
});

async function waitForTransitions(page: Page, expected: boolean[]) {
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { paginationEntries: boolean[] }).paginationEntries,
      ),
    )
    .toEqual(expected);
}

async function scrollToEnd(page: Page) {
  await page.getByRole("feed").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
}

test.beforeEach(async ({ page }) => {
  await page.route("**/*", async (route) => {
    if (route.request().url() === fixtureUrl && route.request().isNavigationRequest()) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    } else {
      await route.abort();
      throw new Error("Unexpected external request in pagination fixture");
    }
  });
  await page.clock.setFixedTime(10_000);
  await page.goto(fixtureUrl);
  await expect(page.getByRole("article")).toHaveCount(2);
  await waitForTransitions(page, [false]);
  await scrollToEnd(page);
  await expect(page.getByRole("article")).toHaveCount(4);
  await waitForTransitions(page, [false, true, false]);

  // Keep real timers/rendering, but move Date.now deterministically so the
  // second native intersection must occur within the 1000ms cooldown.
  await page.clock.setFixedTime(10_100);
  await scrollToEnd(page);
  await waitForTransitions(page, [false, true, false, true]);
  await expect(page.getByRole("article")).toHaveCount(4);
});

test("scrolling to the end during cooldown eventually adds exactly one page", async ({ page }) => {
  await page.clock.setFixedTime(12_000);
  await expect(page.getByRole("article")).toHaveCount(6, { timeout: 5000 });
  await waitForTransitions(page, [false, true, false, true, false]);
});

test("leaving the end before the cooldown expires cancels the queued page", async ({ page }) => {
  await page.getByRole("feed").evaluate((el) => {
    el.scrollTop = 0;
  });
  await waitForTransitions(page, [false, true, false, true, false]);
  await page.clock.setFixedTime(12_000);
  // Real delay deliberately exceeds the scheduled 900ms + 16ms; there must
  // be no deferred page after a native leave transition.
  await page.waitForTimeout(1200);
  await expect(page.getByRole("article")).toHaveCount(4);
});

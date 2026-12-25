import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

// Actual SearchBar, history and saved-search hooks; all data stays on this synthetic origin.
const fixtureUrl = "https://rss-saved-search.test/";
let html = "";
const errors = new WeakMap<Page, string[]>();

test.beforeAll(async () => {
  const root = resolve(import.meta.dirname, "..");
  const [{ outputFiles }, css] = await Promise.all([
    build({
      absWorkingDir: root,
      stdin: {
        resolveDir: root,
        sourcefile: "synthetic-saved-search.tsx",
        loader: "tsx",
        contents: `
          import { useRef, useState } from "react";
          import { createRoot } from "react-dom/client";
          import SearchBar from "./src/components/article-list-header/SearchBar";
          import ImportExportTabPanel from "./src/components/user-settings/ImportExportTabPanel";
          import { ToastProvider } from "./src/contexts/ToastContext";
          import { ArticleFilterProvider } from "./src/contexts/ArticleFilterContext";
          import { useKeyboardNav } from "./src/hooks/useKeyboardNav";
          import { makeArticle } from "./e2e/helpers/article";
          function Fixture() {
            const [rawQuery, updateQuery] = useState("");
            const [mounted, setMounted] = useState(true);
            const [settingsOpen, setSettingsOpen] = useState(false);
            const [notice, setNotice] = useState("");
            const toast = { toasts: [], success: setNotice, error: setNotice, info: setNotice, undo: () => {}, dismiss: () => {} };
            const searchRef = useRef(null);
            const articles = ["current", "next"].map((id) => makeArticle({ id, title: id }));
            const [selected, setSelected] = useState(articles[0]);
            const [readIds, setReadIds] = useState(new Set());
            const [actions, setActions] = useState(0);
            const action = () => setActions((value) => value + 1);
            useKeyboardNav({
              filteredArticles: articles, feeds: [], pinnedFeedIds: new Set(),
              selectedFeedId: null, selectedArticle: selected, readIds,
              readBeforeTimestamp: null, readingListIds: new Set(), likeIds: new Set(),
              setSelectedArticle: setSelected, onSelectFeed: action,
              markRead: (id) => setReadIds((ids) => new Set([...ids, id])),
              markBulkRead: action, markAllRead: action, toggleBookmark: action,
              toggleRead: action, toggleReadingList: action, toggleLike: action,
              showToast: () => {}, fontSize: "medium", onChangeFontSize: action,
              fontFamily: "sans", onChangeFontFamily: action, layout: "list",
              onChangeLayout: action, unreadOnly: false, toggleUnreadOnly: action,
              bookmarkOnly: false, toggleBookmarkOnly: action, readingListOnly: false,
              toggleReadingListOnly: action, likeOnly: false, toggleLikeOnly: action,
              noteOnly: false, toggleNoteOnly: action, resetAllFilters: action,
              digestMode: false, toggleDigestMode: action, toggleSortOrder: () => "newest",
              cycleDateRange: () => "all", cycleReadingTimeRange: () => "all",
              readingTimeRange: "all", searchRef, refreshFeeds: async () => {},
              retryFeed: async () => {}, snoozeArticle: action, onShowSnoozeMenu: action,
              onShowFeedSwitcher: action, onShowReadingStats: action,
              confirm: async () => true, autoMode: false, toggleAutoMode: action,
              ttsSupported: false, cycleTtsRate: () => 1,
            });
            return <ToastProvider value={toast}><section className="fixture-controls">
              {mounted && <ArticleFilterProvider value={{ rawQuery, updateQuery, searchRef }}>
                <SearchBar />
              </ArticleFilterProvider>}
              <button onClick={() => updateQuery("title:newer")}>外から検索を変更</button>
              <button onClick={() => setMounted((value) => !value)}>検索を表示・非表示</button>
              <button>次の操作</button>
              <button onClick={() => setSettingsOpen(value => !value)}>取り込み設定</button>
              {settingsOpen && <ImportExportTabPanel userId="synthetic" hidden={false} articles={[]} notes={{}} setNote={() => {}} bookmarkIds={new Set()} readingListIds={new Set()} toggleBookmark={() => {}} toggleReadingList={() => {}} collections={[]} addArticlesToCollection={async () => {}} />}
              <output aria-label="取り込み結果">{notice}</output>
              <output aria-label="現在の検索">{rawQuery}</output>
              <output aria-label="選択中の記事">{selected.id}</output>
              <output aria-label="既読の記事">{[...readIds].join(",")}</output>
              <output aria-label="背景の操作回数">{actions}</output>
              <main aria-label="記事本文" tabIndex={0} style={{ height: 120, overflow: "auto" }}>
                <div style={{ height: 2000 }}>Synthetic article content</div>
              </main>
            </section></ToastProvider>;
          }
          // Match Next App Router's document-level React event delegation.
          createRoot(document).render(<html lang="ja"><head>
            <meta charSet="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
            <link rel="icon" href="data:," /><style>{globalThis.fixtureCSS}</style>
          </head><body><Fixture /></body></html>);
        `,
      },
      bundle: true,
      write: false,
      format: "iife",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"test"' },
    }),
    postcss([tailwind({ base: root })]).process(
      await readFile(resolve(root, "app/globals.css"), "utf8"),
      { from: resolve(root, "app/globals.css") },
    ),
  ]);
  const styles = `${css.css}.fixture-controls{max-width:380px;margin:32px auto}.fixture-controls>button{display:block;margin-top:80px}`;
  html = `<!doctype html><html lang="ja"><meta charset="utf-8"><script>globalThis.fixtureCSS=${JSON.stringify(styles).replaceAll("</script", "<\\/script")};${outputFiles![0].text.replaceAll("</script", "<\\/script")}</script></html>`;
});

test.beforeEach(async ({ page }) => {
  const collected: string[] = [];
  errors.set(page, collected);
  page.on("pageerror", (error) => collected.push(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (
      request.url() === fixtureUrl &&
      request.method() === "GET" &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    ) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    } else if (request.url() === `${fixtureUrl}api/clip/token` && request.method() === "GET") {
      // The real settings panel also mounts SingleFileSettings. Supply only
      // synthetic empty metadata; token mutation and every other request stay blocked.
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ token: null }),
      });
    } else {
      collected.push(`unexpected ${request.method()} ${request.url()}`);
      await route.abort();
    }
  });
  await page.goto(fixtureUrl);
});
test.afterEach(async ({ page }) => {
  expect(errors.get(page)).toEqual([]);
  expect(page.url()).toBe(fixtureUrl);
  await expect(page.getByLabel("選択中の記事")).toHaveText("current");
  await expect(page.getByLabel("既読の記事")).toBeEmpty();
  await expect(page.getByLabel("背景の操作回数")).toHaveText("0");
  expect(await page.getByRole("main", { name: "記事本文" }).evaluate((el) => el.scrollTop)).toBe(0);
});

async function saved(page: Page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem("rss-saved-searches") ?? "[]"));
}
async function openWithPointer(page: Page, query = "title:original") {
  await page.getByRole("combobox").fill(query);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByLabel("検索を保存するための名前")).toBeFocused();
}

for (const key of ["Enter", "Space"]) {
  test(`keyboard ${key} opens Save and submits from its button after Tab`, async ({ page }) => {
    const search = page.getByRole("combobox");
    await search.fill("title:keyboard");
    await search.press("Tab");
    await expect(page.getByRole("button", { name: "保存", exact: true })).toBeFocused();
    await page.keyboard.press(key);
    const name = page.getByLabel("検索を保存するための名前");
    await expect(name).toBeFocused();
    await name.fill("Keyboard");
    await name.press("Tab");
    const submit = page.getByRole("button", { name: "保存", exact: true });
    await expect(submit).toBeFocused();
    expect(await saved(page)).toEqual([]);
    await page.keyboard.press(key);
    await expect(name).toHaveCount(0);
    await expect(search).toBeFocused();
    expect(await saved(page)).toMatchObject([{ name: "Keyboard", query: "title:keyboard" }]);
  });
}

test("Tab from the naming input preserves the editor until Save is activated", async ({ page }) => {
  await openWithPointer(page);
  const name = page.getByLabel("検索を保存するための名前");
  await name.fill("Tabbed");
  await name.press("Tab");
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeFocused();
  await expect(name).toBeVisible();
  expect(await saved(page)).toEqual([]);
});

test("Enter in the name saves once, closes, then reuses the persisted query with arrows", async ({
  page,
}) => {
  await openWithPointer(page);
  const name = page.getByLabel("検索を保存するための名前");
  await name.fill("Reusable");
  await name.press("Enter");
  await expect(name).toHaveCount(0);
  await expect(page.getByRole("combobox")).toBeFocused();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  expect(await saved(page)).toMatchObject([{ name: "Reusable", query: "title:original" }]);
  await page.reload();
  const search = page.getByRole("combobox");
  await search.focus();
  await expect(page.getByRole("option", { name: "Reusable" })).toBeVisible();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(search).toHaveValue("title:original");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  expect(await saved(page)).toHaveLength(1);
});

test("Escape from the Save button cancels without clearing the query and can reopen", async ({
  page,
}) => {
  await openWithPointer(page);
  await page.getByLabel("検索を保存するための名前").press("Tab");
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
  const search = page.getByRole("combobox");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("title:original");
  expect(await saved(page)).toEqual([]);
  await search.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("検索を保存するための名前")).toBeFocused();
});

test("Cancel and outside focus dismiss without saving or stealing the destination focus", async ({
  page,
}) => {
  await openWithPointer(page);
  await page.getByRole("button", { name: "キャンセル", exact: true }).click();
  await expect(page.getByRole("combobox")).toBeFocused();
  expect(await saved(page)).toEqual([]);
  await openWithPointer(page);
  const next = page.getByRole("button", { name: "次の操作", exact: true });
  await next.click();
  await expect(next).toBeFocused();
  await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
  expect(await saved(page)).toEqual([]);
});

test("blank names stay editable and never create saved entries", async ({ page }) => {
  await openWithPointer(page);
  const name = page.getByLabel("検索を保存するための名前");
  await name.fill("   ");
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await name.press("Enter");
  await expect(name).toBeFocused();
  expect(await saved(page)).toEqual([]);
  await name.fill("Valid");
  await name.press("Enter");
  expect(await saved(page)).toMatchObject([{ name: "Valid" }]);
});

test("pointer cancellation before release does not open or submit Save", async ({ page }) => {
  await page.getByRole("combobox").fill("title:pointer");
  let box = (await page.getByRole("button", { name: "保存", exact: true }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
  expect(await saved(page)).toEqual([]);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByLabel("検索を保存するための名前").fill("Pointer");
  box = (await page.getByRole("button", { name: "保存", exact: true }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  expect(await saved(page)).toEqual([]);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  expect(await saved(page)).toEqual([]);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  expect(await saved(page)).toMatchObject([{ name: "Pointer", query: "title:pointer" }]);
});

test("repeated saves replace the same name while retaining the newest query", async ({ page }) => {
  for (const query of ["title:first", "title:second"]) {
    await openWithPointer(page, query);
    await page.getByLabel("検索を保存するための名前").fill("Same name");
    await page.getByRole("button", { name: "保存", exact: true }).click();
  }
  expect(await saved(page)).toMatchObject([{ name: "Same name", query: "title:second" }]);
  expect(await saved(page)).toHaveLength(1);
  await page.reload();
  await page.getByRole("combobox").focus();
  await page.getByRole("option", { name: "Same name" }).click();
  await expect(page.getByRole("combobox")).toHaveValue("title:second");
});

test("returning to search cancels the old editor before a newer search is saved", async ({
  page,
}) => {
  await openWithPointer(page);
  await page.getByLabel("検索を保存するための名前").fill("Discarded");
  await page.getByRole("combobox").fill("title:newer");
  await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
  expect(await saved(page)).toEqual([]);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByLabel("検索を保存するための名前")).toHaveValue("title:newer");
  await page.getByLabel("検索を保存するための名前").press("Enter");
  expect(await saved(page)).toMatchObject([{ name: "title:newer", query: "title:newer" }]);
});

test("unmounting an interrupted editor never saves it or restores it on remount", async ({
  page,
}) => {
  await openWithPointer(page);
  await page.getByLabel("検索を保存するための名前").fill("Abandoned");
  const toggle = page.getByRole("button", { name: "検索を表示・非表示" });
  await toggle.click();
  await toggle.click();
  await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
  expect(await saved(page)).toEqual([]);
  await expect(toggle).toBeFocused();
});

test.describe("mobile touch", () => {
  test.use({ hasTouch: true });
  test("saves and reuses a search without navigation", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("combobox").fill("title:mobile");
    await page.getByRole("button", { name: "保存", exact: true }).tap();
    const name = page.getByLabel("検索を保存するための名前");
    await expect(name).toBeFocused();
    await name.fill("Mobile");
    await page.screenshot({ path: testInfo.outputPath("mobile-save-editor.png") });
    await page.getByRole("button", { name: "保存", exact: true }).tap();
    expect(await saved(page)).toMatchObject([{ name: "Mobile", query: "title:mobile" }]);
    await page.getByRole("combobox").blur();
    await page.getByRole("combobox").focus();
    await page.getByRole("option", { name: "Mobile" }).tap();
    await expect(page.getByRole("combobox")).toHaveValue("title:mobile");
  });
});

test("IME confirmation leaves the form open without saving", async ({ page }) => {
  await openWithPointer(page);
  const name = page.getByLabel("検索を保存するための名前");
  await name.fill("日本語");
  for (const key of ["Enter", "Escape"]) {
    await name.dispatchEvent("keydown", { key, isComposing: true });
    await expect(name).toBeFocused();
    expect(await saved(page)).toEqual([]);
  }
  await name.press("Enter");
  expect(await saved(page)).toMatchObject([{ name: "日本語" }]);
});

for (const key of ["Enter", "Space"]) {
  test(`keyboard ${key} activates Cancel without the reader Space shortcut`, async ({ page }) => {
    await openWithPointer(page);
    await page.getByLabel("検索を保存するための名前").press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "キャンセル", exact: true })).toBeFocused();
    await page.keyboard.press(key);
    await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
    await expect(page.getByRole("combobox")).toBeFocused();
    expect(await saved(page)).toEqual([]);
  });
}

test("reader Space shortcut remains available after the save editor is closed", async ({
  page,
}) => {
  await openWithPointer(page);
  await page.getByLabel("検索を保存するための名前").press("Escape");
  const reader = page.getByRole("main", { name: "記事本文" });
  await reader.focus();
  await reader.press("Space");
  await expect.poll(() => reader.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await reader.evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
  await expect.poll(() => reader.evaluate((el) => el.scrollTop)).toBe(0);
});

for (const width of [390, 1280]) {
  test(`typed search does not reuse an old suggestion at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => {
      localStorage.setItem("rss-search-history", JSON.stringify(["title:history"]));
      localStorage.setItem(
        "rss-saved-searches",
        JSON.stringify([
          { id: "saved", name: "Saved", query: "title:saved", createdAt: "2026-10-03T00:00:00Z" },
        ]),
      );
    });
    await page.reload();
    const search = page.getByRole("combobox");
    await search.focus();
    await search.press("End");
    await search.fill("title:typed");
    await expect(search).toHaveAttribute("aria-expanded", "true");
    await expect(search).not.toHaveAttribute("aria-activedescendant");
    await search.press("Enter");
    await expect(page.getByLabel("現在の検索")).toHaveText("title:typed");
    await expect(search).toHaveValue("title:typed");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem("rss-search-history") ?? "[]")),
    ).toEqual(["title:typed", "title:history"]);
    await search.blur();
    await search.focus();
    await search.fill("title:edited");
    await search.press("Shift+Delete");
    expect(await saved(page)).toHaveLength(1);
    await search.press("ArrowDown");
    await search.press("Enter");
    await expect(search).toHaveValue("title:saved");
  });
}

for (const marker of [{ isComposing: true }, { keyCode: 229 }]) {
  test(`search IME owns candidate controls with ${JSON.stringify(marker)}`, async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem(
        "rss-saved-searches",
        JSON.stringify([
          { id: "saved", name: "Saved", query: "title:saved", createdAt: "2026-10-03T00:00:00Z" },
        ]),
      );
      localStorage.setItem("rss-search-history", JSON.stringify(["title:history"]));
    });
    await page.reload();
    const search = page.getByRole("combobox");
    await search.fill("日本語の検索");
    await search.press("End");
    const before = await page.evaluate(() => ({
      saved: localStorage.getItem("rss-saved-searches"),
      history: localStorage.getItem("rss-search-history"),
    }));
    await search.dispatchEvent("compositionstart");
    for (const key of ["Enter", "Escape", "ArrowDown", "ArrowUp", "Home", "End", "Delete"]) {
      const active = await search.getAttribute("aria-activedescendant");
      const prevented = await search.evaluate(
        (element, init) => {
          const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
          element.dispatchEvent(event);
          return event.defaultPrevented;
        },
        { key, shiftKey: key === "Delete", ...marker },
      );
      expect(prevented).toBe(false);
      await expect(search).toHaveValue("日本語の検索");
      await expect(search).toBeFocused();
      await expect(search).toHaveAttribute("aria-expanded", "true");
      await expect(search).toHaveAttribute("aria-activedescendant", active!);
    }
    await search.dispatchEvent("compositionend", { data: "日本語の検索" });
    expect(
      await page.evaluate(() => ({
        saved: localStorage.getItem("rss-saved-searches"),
        history: localStorage.getItem("rss-search-history"),
      })),
    ).toEqual(before);
    await search.press("Home");
    await search.press("Enter");
    await expect(search).toHaveValue("title:saved");
    await expect(search).toHaveAttribute("aria-expanded", "false");
    await search.blur();
    await search.focus();
    const active = await search.getAttribute("aria-activedescendant");
    await search.dispatchEvent("keydown", { key: "Delete", shiftKey: true, ...marker });
    await expect(search).toHaveAttribute("aria-activedescendant", active!);
    expect(await saved(page)).toHaveLength(1);
    await search.press("Shift+Delete");
    expect(await saved(page)).toEqual([]);
    await search.press("Escape");
    await expect(search).toHaveValue("title:saved");
    await search.press("Escape");
    await expect(search).toHaveValue("");
  });

  test(`search IME does not record incomplete history with ${JSON.stringify(marker)}`, async ({
    page,
  }) => {
    const search = page.getByRole("combobox");
    await search.fill("日本語の検索");
    await search.dispatchEvent("compositionstart");
    await search.dispatchEvent("keydown", { key: "Enter", ...marker });
    expect(await page.evaluate(() => localStorage.getItem("rss-search-history"))).toBeNull();
    await expect(search).toHaveValue("日本語の検索");
    await expect(search).toBeFocused();
    await search.dispatchEvent("compositionend", { data: "日本語の検索" });
    await search.press("Enter");
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem("rss-search-history") ?? "[]")),
    ).toEqual(["日本語の検索"]);
  });
}

for (const width of [390, 1280]) {
  test(`imported searches survive a later save and remount at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("button", { name: "取り込み設定", exact: true }).click();
    const entry = {
      id: "synthetic-import",
      name: "Imported",
      query: "title:imported",
      createdAt: "2026-10-18",
    };
    await page.locator('[data-setting-id="saved-searches"] input[type="file"]').setInputFiles({
      name: "saved-searches.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ searches: [entry] })),
    });
    await expect(page.getByLabel("取り込み結果")).toHaveText("1件の検索条件を取り込みました");
    await page.getByRole("button", { name: "取り込み設定", exact: true }).click();
    await page.getByRole("combobox").focus();
    await expect(page.getByRole("option", { name: /Imported/ })).toBeVisible();
    await openWithPointer(page, "title:new");
    await page.getByLabel("検索を保存するための名前").fill("New");
    await page.getByLabel("検索を保存するための名前").press("Enter");
    expect(await saved(page)).toMatchObject([{ name: "New" }, entry]);
    await page.reload();
    await page.getByRole("combobox").focus();
    await expect(page.getByRole("option", { name: /Imported/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /New/ })).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath(`import-retained-${width}.png`),
      fullPage: true,
    });
  });
}

test("quota failure does not claim import success or close a save draft, and retry retains prior entries", async ({
  page,
}) => {
  await openWithPointer(page);
  await page.getByLabel("検索を保存するための名前").fill("Existing");
  await page.getByLabel("検索を保存するための名前").press("Enter");
  const before = await saved(page);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    (
      globalThis as typeof globalThis & { restoreSyntheticStorage: () => void }
    ).restoreSyntheticStorage = () => {
      Storage.prototype.setItem = original;
    };
    Storage.prototype.setItem = function (key, value) {
      if (key === "rss-saved-searches")
        throw new DOMException("Synthetic quota", "QuotaExceededError");
      return original.call(this, key, value);
    };
  });
  await page.getByRole("button", { name: "取り込み設定", exact: true }).click();
  await page.locator('[data-setting-id="saved-searches"] input[type="file"]').setInputFiles({
    name: "synthetic.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        searches: [{ id: "new", name: "Imported", query: "q", createdAt: "2026-10-18" }],
      }),
    ),
  });
  await expect(page.getByLabel("取り込み結果")).toContainText("保存できませんでした");
  expect(await saved(page)).toEqual(before);
  await page.getByRole("button", { name: "取り込み設定", exact: true }).click();
  await openWithPointer(page, "title:retry");
  await page.getByLabel("検索を保存するための名前").fill("Retry");
  await page.getByLabel("検索を保存するための名前").press("Enter");
  await expect(page.getByLabel("検索を保存するための名前")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("保存できませんでした");
  expect(await saved(page)).toEqual(before);
  await page.evaluate(() =>
    (
      globalThis as typeof globalThis & { restoreSyntheticStorage: () => void }
    ).restoreSyntheticStorage(),
  );
  await page.getByLabel("検索を保存するための名前").press("Enter");
  await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await saved(page)).toMatchObject([{ name: "Retry" }, ...before]);
});

async function sibling(page: Page) {
  const other = await page.context().newPage();
  const collected: string[] = [];
  errors.set(other, collected);
  other.on("pageerror", (error) => collected.push(error.message));
  await other.route("**/*", async (route) => {
    const request = route.request();
    if (
      request.url() === fixtureUrl &&
      request.method() === "GET" &&
      request.isNavigationRequest() &&
      request.frame() === other.mainFrame()
    ) {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    } else if (request.url() === `${fixtureUrl}api/clip/token` && request.method() === "GET") {
      await route.fulfill({ contentType: "application/json", body: '{"token":null}' });
    } else {
      collected.push(`unexpected ${request.method()} ${request.url()}`);
      await route.abort();
    }
  });
  await other.goto(fixtureUrl);
  return other;
}
async function saveNamed(page: Page, name: string) {
  await openWithPointer(page, `title:${name}`);
  await page.getByLabel("検索を保存するための名前").fill(name);
  await page.getByLabel("検索を保存するための名前").press("Enter");
  await expect(page.getByLabel("検索を保存するための名前")).toHaveCount(0);
}
async function armStorageBarrier(page: Page) {
  await page.evaluate(() => {
    (
      globalThis as typeof globalThis & { savedSearchStorageEvent: Promise<void> }
    ).savedSearchStorageEvent = new Promise((resolve) => {
      const received = (event: StorageEvent) => {
        if (event.key !== "rss-saved-searches" || event.storageArea !== localStorage) return;
        window.removeEventListener("storage", received);
        // Let the production subscriber publish and React commit before testing
        // the draft/focus that must survive that event, rather than racing it.
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      };
      window.addEventListener("storage", received);
    });
  });
}
async function waitForStorageBarrier(page: Page) {
  await page.evaluate(
    () =>
      (globalThis as typeof globalThis & { savedSearchStorageEvent: Promise<void> })
        .savedSearchStorageEvent,
  );
}
async function assertSiblingIdle(page: Page) {
  expect(errors.get(page)).toEqual([]);
  await expect(page.getByLabel("選択中の記事")).toHaveText("current");
  await expect(page.getByLabel("既読の記事")).toBeEmpty();
  await expect(page.getByLabel("背景の操作回数")).toHaveText("0");
}

for (const width of [390, 1280]) {
  test(`other-tab saves preserve the open naming draft and its later save at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await saveNamed(page, "Initial");
    const other = await sibling(page);
    await other.setViewportSize({ width, height: 900 });
    await openWithPointer(other, "title:second");
    const name = other.getByLabel("検索を保存するための名前");
    await name.fill("Second draft");
    await armStorageBarrier(other);
    await saveNamed(page, "First tab");
    await waitForStorageBarrier(other);
    await expect(name).toHaveValue("Second draft");
    await expect(name).toBeFocused();
    await expect(other.getByRole("combobox")).toHaveValue("title:second");
    await name.press("Enter");
    expect(await saved(other)).toMatchObject([
      { name: "Second draft" },
      { name: "First tab" },
      { name: "Initial" },
    ]);
    await other.getByRole("combobox").blur();
    await other.getByRole("combobox").focus();
    await expect(other.getByRole("option", { name: /First tab/ })).toBeVisible();
    await expect(page.getByRole("combobox")).toHaveValue("title:First tab");
    await other.screenshot({
      path: test.info().outputPath(`cross-tab-${width}.png`),
      fullPage: true,
    });
    await assertSiblingIdle(other);
    await other.close();
  });
}

test("other-tab list refresh does not silently select a candidate while typing", async ({
  page,
}) => {
  await saveNamed(page, "Initial");
  const other = await sibling(page);
  const search = page.getByRole("combobox");
  await search.blur();
  await search.focus();
  await search.fill("title:typed");
  await expect(search).not.toHaveAttribute("aria-activedescendant");
  await other.evaluate(() => localStorage.setItem("rss-saved-searches", "[]"));
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await other.evaluate(() =>
    localStorage.setItem(
      "rss-saved-searches",
      JSON.stringify([
        { id: "new", name: "New", query: "title:new", createdAt: "2026-10-03T00:00:00Z" },
      ]),
    ),
  );
  await expect(page.getByRole("option", { name: /New/ })).toBeVisible();
  await expect(search).not.toHaveAttribute("aria-activedescendant");
  await search.press("Shift+Delete");
  expect(await saved(page)).toHaveLength(1);
  await search.press("Enter");
  await expect(page.getByLabel("現在の検索")).toHaveText("title:typed");
  await assertSiblingIdle(other);
  await other.close();
});

for (const action of ["Enter", "Shift+Delete"]) {
  test(`other-tab prepend preserves explicit saved selection for ${action}`, async ({ page }) => {
    await saveNamed(page, "B");
    await saveNamed(page, "A");
    const other = await sibling(page);
    const search = page.getByRole("combobox");
    await page.getByRole("main", { name: "記事本文" }).hover();
    await search.blur();
    await search.focus();
    await expect(page.getByRole("option").filter({ hasText: /^A$/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await search.press("ArrowDown");
    await expect(page.getByRole("option").filter({ hasText: /^B$/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await saveNamed(other, "C");
    await expect(page.getByRole("option").filter({ hasText: /^C$/ })).toBeVisible();
    await expect(page.getByRole("option").filter({ hasText: /^B$/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await search.press(action);
    if (action === "Enter") {
      await expect(page.getByLabel("現在の検索")).toHaveText("title:B");
      expect((await saved(page)).map((entry: { name: string }) => entry.name)).toEqual([
        "C",
        "A",
        "B",
      ]);
    } else {
      expect((await saved(page)).map((entry: { name: string }) => entry.name)).toEqual(["C", "A"]);
      await expect(search).not.toHaveAttribute("aria-activedescendant");
    }
    await assertSiblingIdle(other);
    await other.close();
  });
}

test("other-tab same-length replacement clears a removed selection without deleting its replacement", async ({
  page,
}) => {
  await saveNamed(page, "B");
  await saveNamed(page, "A");
  const other = await sibling(page);
  const search = page.getByRole("combobox");
  await page.getByRole("main", { name: "記事本文" }).hover();
  await search.blur();
  await search.focus();
  await search.press("ArrowDown");
  await expect(page.getByRole("option").filter({ hasText: /^B$/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await other.evaluate(() => {
    const existing = JSON.parse(localStorage.getItem("rss-saved-searches") ?? "[]");
    localStorage.setItem(
      "rss-saved-searches",
      JSON.stringify([
        { id: "replacement", name: "C", query: "title:C", createdAt: "2026-10-03T00:00:00Z" },
        existing.find((entry: { name: string }) => entry.name === "A"),
      ]),
    );
  });
  await expect(page.getByRole("option").filter({ hasText: /^C$/ })).toBeVisible();
  await expect(page.getByRole("option").filter({ hasText: /^B$/ })).toHaveCount(0);
  await expect(search).not.toHaveAttribute("aria-activedescendant");
  await search.press("Shift+Delete");
  expect((await saved(page)).map((entry: { name: string }) => entry.name)).toEqual(["C", "A"]);
  await search.press("Enter");
  await expect(page.getByLabel("現在の検索")).toHaveText("title:A");
  await assertSiblingIdle(other);
  await other.close();
});

test("other-tab removal and clear update candidates without resurrecting removed searches", async ({
  page,
}) => {
  await saveNamed(page, "Initial");
  const other = await sibling(page);
  await other.getByRole("combobox").focus();
  await expect(other.getByRole("option", { name: /Initial/ })).toBeVisible();
  await page.getByRole("combobox").blur();
  await page.getByRole("combobox").focus();
  await page.getByRole("combobox").press("Shift+Delete");
  await expect(other.getByRole("option", { name: /Initial/ })).toHaveCount(0);
  await saveNamed(other, "New");
  expect(await saved(page)).toMatchObject([{ name: "New" }]);
  await page.getByRole("combobox").blur();
  await page.getByRole("combobox").focus();
  await expect(page.getByRole("option", { name: /New/ })).toBeVisible();
  await other.evaluate(() => localStorage.clear());
  await expect(page.getByRole("option", { name: /New/ })).toHaveCount(0);
  await saveNamed(page, "After clear");
  expect(await saved(other)).toMatchObject([{ name: "After clear" }]);
  await assertSiblingIdle(other);
  await other.close();
});

test("an import from another tab is retained when the current tab subsequently saves", async ({
  page,
}) => {
  await saveNamed(page, "Initial");
  const other = await sibling(page);
  await openWithPointer(other, "title:second");
  await other.getByLabel("検索を保存するための名前").fill("Second");
  await armStorageBarrier(other);
  await page.getByRole("button", { name: "取り込み設定", exact: true }).click();
  await page.locator('[data-setting-id="saved-searches"] input[type="file"]').setInputFiles({
    name: "synthetic.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        searches: [
          {
            id: "external-import",
            name: "Imported from first tab",
            query: "title:imported",
            createdAt: "2026-10-19",
          },
        ],
      }),
    ),
  });
  await expect(page.getByLabel("取り込み結果")).toHaveText("1件の検索条件を取り込みました");
  await waitForStorageBarrier(other);
  await expect(other.getByLabel("検索を保存するための名前")).toHaveValue("Second");
  await expect(other.getByLabel("検索を保存するための名前")).toBeFocused();
  await other.getByLabel("検索を保存するための名前").press("Enter");
  expect(await saved(page)).toMatchObject([
    { name: "Second" },
    { name: "Imported from first tab" },
    { name: "Initial" },
  ]);
  await assertSiblingIdle(other);
  await other.close();
});

test("malformed other-tab data is not overwritten by an open draft, and recovery retains current entries", async ({
  page,
}) => {
  await saveNamed(page, "Initial");
  const valid = await saved(page);
  const other = await sibling(page);
  await openWithPointer(other, "title:recover");
  const name = other.getByLabel("検索を保存するための名前");
  await name.fill("Recovery");
  await page.evaluate(() => localStorage.setItem("rss-saved-searches", '[{"name":"partial"}]'));
  await expect(other.getByRole("alert")).toContainText("上書きはしていません");
  await name.press("Enter");
  await expect(name).toBeVisible();
  await expect(name).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem("rss-saved-searches"))).toBe(
    '[{"name":"partial"}]',
  );
  await page.evaluate(
    (initial) =>
      localStorage.setItem(
        "rss-saved-searches",
        JSON.stringify([
          { id: "newer", name: "Newer external", query: "title:newer", createdAt: "2026-10-19" },
          ...initial,
        ]),
      ),
    valid,
  );
  await expect(other.getByRole("alert")).toHaveCount(0);
  await name.press("Enter");
  expect(await saved(page)).toMatchObject([
    { name: "Recovery" },
    { name: "Newer external" },
    { name: "Initial" },
  ]);
  await assertSiblingIdle(other);
  await other.close();
});

test("a denied fresh read leaves the naming draft open and never overwrites current storage", async ({
  page,
}) => {
  await saveNamed(page, "Initial");
  const before = await saved(page);
  const other = await sibling(page);
  await openWithPointer(other, "title:recover");
  const name = other.getByLabel("検索を保存するための名前");
  await name.fill("Recovery");
  await other.evaluate(() => {
    const original = Storage.prototype.getItem;
    (globalThis as typeof globalThis & { restoreRead: () => void }).restoreRead = () => {
      Storage.prototype.getItem = original;
    };
    Storage.prototype.getItem = function (key) {
      if (key === "rss-saved-searches")
        throw new DOMException("Synthetic denied read", "SecurityError");
      return original.call(this, key);
    };
  });
  await name.press("Enter");
  await expect(name).toBeVisible();
  await expect(other.getByRole("alert")).toContainText("上書きはしていません");
  expect(await saved(page)).toEqual(before);
  await saveNamed(page, "External");
  await other.evaluate(() =>
    (globalThis as typeof globalThis & { restoreRead: () => void }).restoreRead(),
  );
  await name.press("Enter");
  expect(await saved(page)).toMatchObject([
    { name: "Recovery" },
    { name: "External" },
    { name: "Initial" },
  ]);
  await assertSiblingIdle(other);
  await other.close();
});

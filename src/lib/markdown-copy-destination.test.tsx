import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { marked } from "marked";
import { makeArticle } from "../../e2e/helpers/article";
import { getShortcutDef, type ShortcutContext } from "../config/shortcuts";
import SelectionExcludePopup from "../components/article-view/SelectionExcludePopup";
import { ArticleFilterProvider, type ArticleFilter } from "../contexts/ArticleFilterContext";
import { ToastProvider } from "../contexts/ToastContext";

const urls = [
  "https://example.invalid/item)2026?lang=ja#section",
  "https://example.invalid/item(2026",
  "https://example.invalid/wiki/Name_(topic)?x=1&y=2",
  "https://example.invalid/item%28encoded%29",
  "https://example.invalid/article",
];

const writeText = vi.fn<(value: string) => Promise<void>>();
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});
afterEach(() => {
  cleanup();
  if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});

async function copiedLinks() {
  expect(writeText).toHaveBeenCalledTimes(1);
  const html = await marked.parse(writeText.mock.calls[0][0]);
  const document = new DOMParser().parseFromString(html, "text/html");
  return Array.from(document.querySelectorAll("a"), (link) => link.getAttribute("href"));
}

function invokeCopyShortcut(link: string | null) {
  const showToast = vi.fn();
  const selectedArticle = link === null ? null : makeArticle({ title: "Example", link });
  const ctx = { selectedArticle, showToast } as unknown as ShortcutContext;
  getShortcutDef("C")!.handler!(ctx, new KeyboardEvent("keydown", { key: "C" }));
  return showToast;
}

describe("keyboard Markdown link copy", () => {
  it.each(urls)("retains the article destination for %s", async (url) => {
    const showToast = invokeCopyShortcut(url);
    expect(await copiedLinks()).toEqual([url]);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("Markdownリンクをコピーしました"));
  });

  it("does not write when no article is selected", () => {
    expect(invokeCopyShortcut(null)).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("selection quote copy", () => {
  it.each(urls)("preserves the selected text and article destination for %s", async (url) => {
    const onClose = vi.fn();
    const updateQuery = vi.fn();
    const success = vi.fn();
    const error = vi.fn();
    const filter = { updateQuery } as unknown as ArticleFilter;
    render(
      <ArticleFilterProvider value={filter}>
        <ToastProvider
          value={{ info: vi.fn(), success, error, undo: vi.fn(), dismiss: vi.fn(), toasts: [] }}
        >
          <SelectionExcludePopup
            popup={{ x: 60, top: 20, bottom: 40, text: "Line one\nLine two" }}
            article={{ title: "Example", link: url }}
            onClose={onClose}
          />
        </ToastProvider>
      </ArticleFilterProvider>,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "引用をコピー" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("> Line one\n> Line two");
    expect(await copiedLinks()).toEqual([url]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(updateQuery).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    await waitFor(() => expect(success).toHaveBeenCalledWith("引用をコピーしました"));
  });
});

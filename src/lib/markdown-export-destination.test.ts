import { beforeEach, describe, expect, it, vi } from "vitest";
import { marked } from "marked";
import { makeArticle } from "../../e2e/helpers/article";
import { makeFeed } from "../../e2e/helpers/feed";
import { downloadBlob } from "@/lib/download";
import { exportArticlesToMarkdown, exportNotesToMarkdown } from "./export-markdown";
import {
  articleToMarkdownCitation,
  articleToMarkdownLink,
  htmlToMarkdown,
} from "./html-to-markdown";

vi.mock("@/lib/download", () => ({ downloadBlob: vi.fn() }));

const urls = [
  "https://example.invalid/item)2026?lang=ja#section",
  "https://example.invalid/item(2026",
  "https://example.invalid/wiki/Name_(topic)?x=1&y=2",
  "https://example.invalid/item%28encoded%29",
  "https://example.invalid/article",
];

async function destinations(markdown: string) {
  const html = await marked.parse(markdown);
  const document = new DOMParser().parseFromString(html, "text/html");
  return {
    links: Array.from(document.querySelectorAll("a"), (link) => link.getAttribute("href")),
    images: Array.from(document.querySelectorAll("img"), (image) => image.getAttribute("src")),
  };
}

async function mostRecentDownload() {
  const calls = vi.mocked(downloadBlob).mock.calls;
  expect(calls).toHaveLength(1);
  return calls[0][0].text();
}

describe("Markdown exports preserve the article URL", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(urls)("preserves link and citation destination for %s", async (url) => {
    const article = makeArticle({ link: url, title: "Example" });
    expect((await destinations(articleToMarkdownLink(article))).links).toEqual([url]);
    const citation = articleToMarkdownCitation(article, makeFeed());
    expect((await destinations(citation)).links).toEqual([url]);
  });

  it.each(urls)("preserves HTML link and image destination for %s", async (url) => {
    const html = `<p><a href="${url}">Example</a><img src="${url}" alt="Figure"></p>`;
    const markdown = htmlToMarkdown(html);
    expect(await destinations(markdown)).toEqual({ links: [url], images: [url] });
  });

  it.each(urls)("preserves the selected article in a Markdown download for %s", async (url) => {
    const article = makeArticle({ id: "selected", link: url, title: "Example" });
    const other = makeArticle({ id: "other", link: "https://example.invalid/not-selected" });
    exportArticlesToMarkdown([article, other], new Set([article.id]), [makeFeed()], "bookmark");
    expect((await destinations(await mostRecentDownload())).links).toEqual([url]);
  });

  it.each(urls)("preserves the article destination in a notes download for %s", async (url) => {
    const article = makeArticle({ link: url, title: "Example" });
    exportNotesToMarkdown([article], { [article.id]: "Two lines\nMy note" }, [makeFeed()]);
    const markdown = await mostRecentDownload();
    expect(markdown).toContain("> Two lines\n> My note");
    expect((await destinations(markdown)).links).toEqual([url]);
  });
});

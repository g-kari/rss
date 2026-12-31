import { cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeArticle } from "../../e2e/helpers/article";
import { makeFeed } from "../../e2e/helpers/feed";
import FeedItem from "../components/feed-item/FeedItemComponent";
import { ToastProvider } from "../contexts/ToastContext";
import type { Article } from "../types";
import { useArticleUnreadStats } from "./useArticleUnreadStats";

afterEach(cleanup);

const READ_IDS = new Set<string>();
const tail = () =>
  Array.from({ length: 5 }, (_, index) =>
    makeArticle({ id: `tail-${index}`, feedHash: "tail", publishedAt: "2026-12-01T00:00:00Z" }),
  );

function setup(articles: Article[]) {
  return renderHook((items: Article[]) => useArticleUnreadStats(items, READ_IDS, null), {
    initialProps: articles,
  });
}

describe("useArticleUnreadStats latest publication", () => {
  it("refreshes a feed when an earlier item changes but the last five stay equal", () => {
    const old = makeArticle({ id: "head", feedHash: "first", publishedAt: "2026-12-01T00:00:00Z" });
    const unchanged = tail();
    const { result, rerender } = setup([old, ...unchanged]);
    rerender([{ ...old, publishedAt: "2026-12-27T15:00:00Z" }, ...unchanged]);
    expect(result.current.lastPublishedByFeed.get("first")).toBe("2026-12-27T15:00:00Z");
  });

  it("removes an old feed and adds the new feed when only the feed identity changes", () => {
    const item = makeArticle({ id: "same", feedHash: "old", publishedAt: "2026-12-02T00:00:00Z" });
    const { result, rerender } = setup([item]);
    rerender([{ ...item, feedHash: "new" }]);
    expect(result.current.lastPublishedByFeed.has("old")).toBe(false);
    expect(result.current.lastPublishedByFeed.get("new")).toBe(item.publishedAt);
  });

  it("uses actual timestamps when a feed has malformed and valid publication dates", () => {
    const { result } = setup([
      makeArticle({ id: "invalid", feedHash: "first", publishedAt: "not-a-date" }),
      makeArticle({ id: "older", feedHash: "first", publishedAt: "2026-12-27T09:00:00+09:00" }),
      makeArticle({ id: "newer", feedHash: "first", publishedAt: "2026-12-27T01:00:00Z" }),
      makeArticle({ id: "invalid-only", feedHash: "unknown", publishedAt: "not-a-date" }),
    ]);
    expect(result.current.lastPublishedByFeed.get("first")).toBe("2026-12-27T01:00:00Z");
    expect(result.current.lastPublishedByFeed.has("unknown")).toBe(false);
  });

  it("preserves the stable map when only unrelated item fields change", () => {
    const items = tail();
    const { result, rerender } = setup(items);
    const oldMap = result.current.lastPublishedByFeed;
    rerender(items.map((item) => ({ ...item, title: "Updated title" })));
    expect(result.current.lastPublishedByFeed).toBe(oldMap);
  });

  it("clears the real sidebar stale badge when the same-length feed refreshes", () => {
    const old = makeArticle({
      id: "head",
      feedHash: "first",
      publishedAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
    });
    const unchanged = tail();
    const feed = makeFeed({ id: "first", title: "Refresh fixture", fetchError: null });
    const toast = {
      toasts: [],
      success: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      undo: vi.fn(),
      dismiss: vi.fn(),
    };
    const props = {
      feed,
      count: 1,
      isSelected: false,
      isPinned: false,
      animationIndex: 0,
      onSelect: vi.fn(),
      onMarkAllRead: vi.fn(),
      onDelete: vi.fn(),
      onTogglePin: vi.fn(),
      onRename: vi.fn(async () => {}),
      onRetry: vi.fn(async () => {}),
    };
    function Fixture({ articles }: { articles: Article[] }) {
      const { lastPublishedByFeed } = useArticleUnreadStats(articles, READ_IDS, null);
      return (
        <ToastProvider value={toast}>
          <FeedItem {...props} lastPublishedAt={lastPublishedByFeed.get(feed.id)} />
        </ToastProvider>
      );
    }
    const { rerender } = render(<Fixture articles={[old, ...unchanged]} />);
    expect(screen.getByTitle("30日以上新着なし")).toBeInTheDocument();
    rerender(
      <Fixture articles={[{ ...old, publishedAt: new Date().toISOString() }, ...unchanged]} />,
    );
    expect(screen.queryByTitle("30日以上新着なし")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh fixture" })).toBeInTheDocument();
  });
});

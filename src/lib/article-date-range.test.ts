import { afterEach, describe, expect, it, vi } from "vitest";
import { makeArticle } from "../../e2e/helpers/article";
import type { DateRange } from "../types";
import { filterAndSortArticles, type ArticleFilterOptions } from "./article-filter";
import { getDateRangeStart } from "./article-utils";

const BASE_OPTS: ArticleFilterOptions = {
  feedId: null,
  feedFilterMap: new Map(),
  readIds: new Set(),
  bookmarkIds: new Set(),
  readingListIds: new Set(),
  likeIds: new Set(),
  historyIds: new Set(),
  historyOrder: [],
  unreadOnly: false,
  bookmarkOnly: false,
  readingListOnly: false,
  likeOnly: false,
  noteOnly: false,
  noteIds: new Set(),
  query: "",
  sortOrder: "newest",
  dateRange: "all",
  activeIds: new Set(),
  nsfwMode: false,
  nsfwFeedIds: new Set(),
  globalFilter: null,
  readBeforeTimestamp: null,
};

type CalendarCase = {
  range: "month" | "year";
  now: [number, number, number];
  expected: [number, number, number];
};

const cases: CalendarCase[] = [
  { range: "month", now: [2025, 2, 31], expected: [2025, 1, 28] },
  { range: "month", now: [2024, 2, 31], expected: [2024, 1, 29] },
  { range: "month", now: [2025, 4, 31], expected: [2025, 3, 30] },
  { range: "year", now: [2024, 1, 29], expected: [2023, 1, 28] },
  { range: "month", now: [2026, 0, 31], expected: [2025, 11, 31] },
  { range: "month", now: [2025, 5, 15], expected: [2025, 4, 15] },
  { range: "year", now: [2025, 1, 28], expected: [2024, 1, 28] },
];

describe("rolling calendar date-range boundaries", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(cases)("$range from $now starts on $expected", ({ range, now, expected }) => {
    // Local calendar components, not UTC arithmetic; retain the wall clock.
    const source = new Date(...now, 12, 34, 56, 789);
    const before = source.getTime();
    expect(getDateRangeStart(range, source)).toEqual(new Date(...expected, 12, 34, 56, 789));
    expect(source.getTime()).toBe(before);
  });

  it("retains today/week/all semantics and does not mutate the source", () => {
    const now = new Date(2025, 2, 31, 17, 42, 5, 678);
    const before = now.getTime();
    expect(getDateRangeStart("today", now)).toEqual(new Date(2025, 2, 31));
    expect(getDateRangeStart("week", now)).toEqual(new Date(2025, 2, 24, 17, 42, 5, 678));
    expect(getDateRangeStart("all", now)).toBeNull();
    expect(now.getTime()).toBe(before);
  });

  it.each([
    {
      range: "month" as DateRange,
      now: new Date(2025, 2, 31, 12, 30, 0, 100),
      boundary: new Date(2025, 1, 28, 12, 30, 0, 100),
    },
    {
      range: "year" as DateRange,
      now: new Date(2024, 1, 29, 12, 30, 0, 100),
      boundary: new Date(2023, 1, 28, 12, 30, 0, 100),
    },
  ])("filters the exact $range boundary", ({ range, now, boundary }) => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const article = (id: string, publishedAt: string | null) =>
      makeArticle({ id, guid: id, publishedAt, createdAt: now.toISOString() });
    const articles = [
      article("recent", now.toISOString()),
      article("at-boundary", boundary.toISOString()),
      article("one-ms-too-old", new Date(boundary.getTime() - 1).toISOString()),
      article("no-published-date", null),
    ];
    expect(
      filterAndSortArticles(articles, { ...BASE_OPTS, dateRange: range }).map((a) => a.id),
    ).toEqual(["recent", "at-boundary"]);
  });
});

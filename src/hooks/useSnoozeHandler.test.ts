import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Article } from "../types";
import { useSnoozeHandler } from "./useSnoozeHandler";

function setup(accepted: boolean, target: string | null = "a1") {
  const articles = [
    { id: "a1", title: "one" },
    { id: "a2", title: "two" },
  ] as Article[];
  const snoozeArticle = vi.fn(() => accepted);
  const setSelectedArticle = vi.fn();
  const toast = { info: vi.fn() };
  const { result } = renderHook(() =>
    useSnoozeHandler({
      snoozeTargetId: target,
      articles,
      filtered: articles,
      snoozeArticle,
      setSelectedArticle,
      toast,
    }),
  );
  return { result, snoozeArticle, setSelectedArticle, toast, articles };
}

describe("calendar snooze transition", () => {
  it("displays the selected date and advances once on save", () => {
    const h = setup(true);
    const untilMs = Date.parse("2026-12-23T13:00:00Z");
    act(() => {
      expect(h.result.current.handleSnooze({ untilMs })).toBe(true);
    });
    expect(h.snoozeArticle).toHaveBeenCalledWith("a1", { untilMs });
    expect(h.toast.info).toHaveBeenCalledWith(expect.stringContaining("までスヌーズ"));
    expect(h.toast.info).not.toHaveBeenCalledWith("0時間スヌーズ");
    expect(h.setSelectedArticle).toHaveBeenCalledExactlyOnceWith(h.articles[1]);
  });
  it("keeps the current article and does not show success when saving rejects", () => {
    const h = setup(false);
    act(() => {
      expect(h.result.current.handleSnooze({ untilMs: 123 })).toBe(false);
    });
    expect(h.toast.info).not.toHaveBeenCalled();
    expect(h.setSelectedArticle).not.toHaveBeenCalled();
  });
  it("rejects a missing target without attempting to save", () => {
    const h = setup(true, "gone");
    act(() => {
      expect(h.result.current.handleSnooze(3600000)).toBe(false);
    });
    expect(h.snoozeArticle).not.toHaveBeenCalled();
  });
});

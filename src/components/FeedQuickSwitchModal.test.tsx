import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import FeedQuickSwitchModal from "./FeedQuickSwitchModal";
import { UnreadStatsProvider } from "../contexts/UnreadStatsContext";
import type { Feed } from "../types";

const feeds: Feed[] = ["A", "B"].map((suffix) => ({
  id: `feed-${suffix}`,
  url: `https://example.test/${suffix}`,
  title: `ニュース ${suffix}`,
  siteUrl: "https://example.test",
  lastFetchedAt: null,
  fetchError: null,
}));

function openSwitcher() {
  const onSelectFeed = vi.fn();
  const onClose = vi.fn();
  render(
    <UnreadStatsProvider
      value={{
        unreadByFeed: new Map(),
        totalUnread: 0,
        lastPublishedByFeed: new Map(),
        readTodayCount: 0,
      }}
    >
      <FeedQuickSwitchModal
        feeds={feeds}
        selectedFeedId={null}
        onSelectFeed={onSelectFeed}
        onClose={onClose}
      />
    </UnreadStatsProvider>,
  );
  const input = screen.getByRole("combobox", { name: "フィードを検索" });
  fireEvent.change(input, { target: { value: "ニュース" } });
  return { input, onSelectFeed, onClose };
}

function activeOption(input: HTMLElement) {
  return input.getAttribute("aria-activedescendant");
}

function composingKey(input: HTMLElement, key: string, mode: "native" | "legacy") {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    isComposing: mode === "native",
  });
  if (mode === "legacy") Object.defineProperty(event, "keyCode", { value: 229 });
  act(() => input.dispatchEvent(event));
  return event;
}

afterEach(cleanup);

describe.each(["native", "legacy"] as const)("FeedQuickSwitchModal composing keys (%s)", (mode) => {
  it.each(["ArrowDown", "ArrowUp", "Enter", "Escape"])(
    "leaves %s to the IME without choosing a feed or closing the dialog",
    (key) => {
      const { input, onSelectFeed, onClose } = openSwitcher();
      if (key === "ArrowUp") fireEvent.keyDown(input, { key: "ArrowDown" });
      const active = activeOption(input);
      expect(active).toBeTruthy();

      const event = composingKey(input, key, mode);

      expect(onSelectFeed).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(activeOption(input)).toBe(active);
      expect(event.defaultPrevented).toBe(false);
    },
  );
});

describe("FeedQuickSwitchModal ordinary keyboard controls", () => {
  it("selects the highlighted feed after composition finishes", () => {
    const { input, onSelectFeed, onClose } = openSwitcher();
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "ニュース B" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(screen.getByRole("option", { name: "ニュース A" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectFeed).toHaveBeenCalledExactlyOnceWith("feed-A");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on non-composing Escape", () => {
    const { input, onSelectFeed, onClose } = openSwitcher();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(onSelectFeed).not.toHaveBeenCalled();
  });

  it("keeps standard Tab focus wrapping in the real dialog trap", () => {
    const { input, onClose } = openSwitcher();
    act(() => input.focus());
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "検索をクリア" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "検索をクリア" }), { key: "Tab" });
    expect(input).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });
});

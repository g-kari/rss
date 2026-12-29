import { act, cleanup, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeArticle } from "../../e2e/helpers/article";
import { useArticlePagination } from "./useArticlePagination";

const articles = Array.from({ length: 12 }, (_, index) =>
  makeArticle({ id: String(index), guid: String(index) }),
);
let observers: MockObserver[];
let roots: HTMLElement[];

class MockObserver {
  target: Element | null = null;
  readonly disconnect = vi.fn();

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    observers.push(this);
  }

  observe(target: Element) {
    this.target = target;
  }

  emit(...states: boolean[]) {
    this.callback(
      states.map(
        (isIntersecting) => ({ target: this.target, isIntersecting }) as IntersectionObserverEntry,
      ),
      this as unknown as IntersectionObserver,
    );
  }
}

function makeSentinel(short = false) {
  const root = document.createElement("div");
  root.style.overflowY = "auto";
  Object.defineProperties(root, {
    scrollHeight: { value: short ? 200 : 1000, configurable: true },
    clientHeight: { value: 200 },
  });
  const sentinel = document.createElement("div");
  root.appendChild(sentinel);
  document.body.appendChild(root);
  roots.push(root);
  return { root, sentinel };
}

function fixture(short = false) {
  const view = renderHook(
    ({ filtered }) => {
      const [page, setPage] = useState(1);
      return useArticlePagination(filtered, page, setPage, 2);
    },
    { initialProps: { filtered: articles } },
  );
  const { root, sentinel } = makeSentinel(short);
  act(() => view.result.current.sentinelRef(sentinel));
  expect(observers.at(-1)?.options?.root).toBe(root);
  return { ...view, observer: observers.at(-1)!, root };
}

function enter(observer: MockObserver) {
  act(() => observer.emit(true));
}
function exit(observer: MockObserver) {
  act(() => observer.emit(false));
}
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  observers = [];
  roots = [];
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  vi.stubGlobal("IntersectionObserver", MockObserver);
});
afterEach(() => {
  cleanup();
  for (const root of roots) root.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useArticlePagination sentinel cooldown", () => {
  it("loads one more page when the user reaches the end during cooldown and stays there", () => {
    const { result, observer } = fixture();
    enter(observer);
    expect(result.current.visible).toHaveLength(4);
    exit(observer);
    advance(100);
    enter(observer);
    expect(result.current.visible).toHaveLength(4);
    advance(899);
    expect(result.current.visible).toHaveLength(4);
    advance(117);
    expect(result.current.visible).toHaveLength(6);
    advance(5000);
    expect(result.current.visible).toHaveLength(6);
  });

  it.each([{ states: [false, true] }, { states: [false, true, false, true] }])(
    "loads exactly one page after batched exit and re-entry: $states",
    ({ states }) => {
      const { result, observer } = fixture();
      enter(observer);
      advance(100);
      act(() => observer.emit(...states));
      expect(result.current.visible).toHaveLength(4);
      advance(899);
      expect(result.current.visible).toHaveLength(4);
      advance(117);
      expect(result.current.visible).toHaveLength(6);
      advance(5000);
      expect(result.current.visible).toHaveLength(6);
    },
  );

  it("does not load for a transient entrance when a batch ends outside", () => {
    const { result, observer } = fixture();
    act(() => observer.emit(true, false));
    expect(result.current.visible).toHaveLength(2);
    advance(2000);
    expect(result.current.visible).toHaveLength(2);
    enter(observer);
    expect(result.current.visible).toHaveLength(4);
  });

  it("cancels a pending retry if a batch ends outside", () => {
    const { result, observer } = fixture();
    enter(observer);
    exit(observer);
    advance(100);
    enter(observer);
    act(() => observer.emit(false, true, false));
    advance(2000);
    expect(result.current.visible).toHaveLength(4);
    enter(observer);
    expect(result.current.visible).toHaveLength(6);
  });

  it("preserves a pending retry across duplicate or empty notifications", () => {
    const { result, observer } = fixture();
    enter(observer);
    exit(observer);
    advance(100);
    enter(observer);
    advance(500);
    act(() => observer.emit(true, true));
    act(() => observer.emit());
    advance(399);
    expect(result.current.visible).toHaveLength(4);
    advance(17);
    expect(result.current.visible).toHaveLength(6);
    advance(2000);
    expect(result.current.visible).toHaveLength(6);
  });

  it("cancels the queued load when the sentinel leaves the viewport", () => {
    const { result, observer } = fixture();
    enter(observer);
    exit(observer);
    advance(100);
    enter(observer);
    exit(observer);
    advance(2000);
    expect(result.current.visible).toHaveLength(4);
    enter(observer);
    expect(result.current.visible).toHaveLength(6);
  });

  it("does not carry a queued load over to a replacement sentinel", () => {
    const { result, observer } = fixture();
    enter(observer);
    exit(observer);
    advance(100);
    enter(observer);
    const replacement = makeSentinel();
    act(() => result.current.sentinelRef(replacement.sentinel));
    expect(observer.disconnect).toHaveBeenCalledOnce();
    advance(2000);
    expect(result.current.visible).toHaveLength(4);
    // Late delivery from a disconnected observer must not change the new page.
    exit(observer);
    enter(observer);
    expect(result.current.visible).toHaveLength(4);
    enter(observers.at(-1)!);
    expect(result.current.visible).toHaveLength(6);
  });

  it("does not queue an extra page after an explicit load already consumed the cooldown", () => {
    const { result, observer } = fixture();
    enter(observer);
    exit(observer);
    advance(100);
    enter(observer);
    advance(900);
    act(() => result.current.loadMore());
    expect(result.current.visible).toHaveLength(6);
    advance(2000);
    expect(result.current.visible).toHaveLength(6);
  });

  it("does not load when filtering leaves no more articles while a retry is pending", () => {
    const { result, observer, rerender } = fixture();
    enter(observer);
    exit(observer);
    advance(100);
    enter(observer);
    rerender({ filtered: articles.slice(0, 4) });
    expect(result.current.hasMore).toBe(false);
    advance(2000);
    rerender({ filtered: articles });
    expect(result.current.visible).toHaveLength(4);
  });

  it("preserves fill-viewport cascade and stops once content overflows", () => {
    const { result, root } = fixture(true);
    advance(1);
    expect(result.current.visible).toHaveLength(4);
    advance(1100);
    expect(result.current.visible).toHaveLength(6);
    Object.defineProperty(root, "scrollHeight", { value: 1000 });
    advance(4000);
    expect(result.current.visible).toHaveLength(6);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useReadState } from "./useReadState";
import { mergeReadStateUpdate, type ReadStateUpdate } from "../lib/read-state-merge";
import type { Article, ReadState, UserProfile } from "../types";

// Unit-test auth boundary only; every fetch is intercepted in memory.
vi.mock("./useAuth", () => ({ getAuthReady: () => Promise.resolve(), getTokenExpiry: () => null }));

const user: UserProfile = {
  id: "fixture-user",
  sub: "fixture-sub",
  email: "fixture@example.invalid",
  name: "Fixture",
  picture: null,
};
const articles = ["a", "b", "c"].map((id) => ({ id, title: id }) as Article);
const initialTime = Date.parse("2026-12-23T12:55:00Z");
const deadline = Date.parse("2026-12-23T13:00:00Z");
const initialC = "2026-12-23T13:30:00.000Z";
let server: ReadState;
let posts: ReadStateUpdate[];
let gets: number;
let unexpected: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(initialTime);
  localStorage.clear();
  server = {
    readIds: [],
    bookmarkIds: [],
    readingListIds: [],
    likeIds: [],
    snoozedUntil: { c: initialC },
  };
  posts = [];
  gets = 0;
  unexpected = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input !== "/api/read-state") {
        unexpected.push(input);
        throw new Error("unexpected test request");
      }
      if (init?.method === "POST") {
        const payload = JSON.parse(String(init.body)) as ReadStateUpdate;
        posts.push(payload);
        server = mergeReadStateUpdate(server, payload);
      } else {
        gets++;
      }
      return new Response(JSON.stringify(server), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  expect(unexpected).toEqual([]);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

async function mount() {
  const hook = renderHook(() => useReadState(user, articles));
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}
async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
}

describe("absolute snooze via real read-state hooks and synthetic API persistence", () => {
  it("writes a single POST with identical deadlines, preserves the unselected row, and reloads the accepted server state", async () => {
    const h = await mount();
    expect(h.result.current.snoozedUntil).toEqual({ c: initialC });
    act(() => {
      expect(h.result.current.snoozeArticle(["a", "b"], { untilMs: deadline })).toBe(true);
    });
    expect(posts).toHaveLength(0);
    await flush();
    const expected = {
      a: new Date(deadline).toISOString(),
      b: new Date(deadline).toISOString(),
      c: initialC,
    };
    expect(posts).toHaveLength(1);
    expect(posts[0]?.snoozedUntil).toEqual(expected);
    expect(server.snoozedUntil).toEqual(expected);
    expect(h.result.current.snoozedUntil).toEqual(expected);
    expect(h.result.current.hasPendingChanges).toBe(false);
    h.unmount();
    localStorage.clear();
    const reloaded = await mount();
    expect(gets).toBe(2);
    expect(reloaded.result.current.snoozedUntil).toEqual(expected);
    await flush();
    expect(posts).toHaveLength(1);
  });
  it("does not write on expiry and preserves unselected state", async () => {
    const h = await mount();
    vi.setSystemTime(deadline);
    act(() => {
      expect(h.result.current.snoozeArticle(["a", "b"], { untilMs: deadline })).toBe(false);
    });
    await flush();
    expect(posts).toHaveLength(0);
    expect(h.result.current.snoozedUntil).toEqual({ c: initialC });
    expect(h.result.current.hasPendingChanges).toBe(false);
  });
  it("keeps the later existing server deadline under the existing merge policy", async () => {
    server.snoozedUntil = { a: "2026-12-23T13:10:00.000Z", c: initialC };
    const h = await mount();
    act(() => {
      expect(h.result.current.snoozeArticle(["a", "b"], { untilMs: deadline })).toBe(true);
    });
    await flush();
    expect(posts).toHaveLength(1);
    expect(posts[0]?.snoozedUntil?.a).toBe("2026-12-23T13:00:00.000Z");
    expect(h.result.current.snoozedUntil).toEqual({
      a: "2026-12-23T13:10:00.000Z",
      b: "2026-12-23T13:00:00.000Z",
      c: initialC,
    });
  });
});

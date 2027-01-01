import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import SnoozeModal from "./SnoozeModal";
import BulkActionToolbar from "./BulkActionToolbar";

function local(hour: number, minute: number) {
  return new Date(2026, 11, 23, hour, minute);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup(start: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  const onSnooze = vi.fn((_selection: number | { untilMs: number }) => true);
  const onClose = vi.fn();
  render(<SnoozeModal articleTitle="sample" onSnooze={onSnooze} onClose={onClose} />);
  return { onSnooze, onClose };
}

describe("SnoozeModal calendar deadline", () => {
  it("keeps the displayed tonight deadline after a wait", () => {
    const h = setup(local(21, 50));
    vi.setSystemTime(local(21, 55));
    fireEvent.click(screen.getByRole("button", { name: /今夜/ }));
    expect(h.onSnooze).toHaveBeenCalledWith({ untilMs: local(22, 0).getTime() });
    expect(h.onClose).toHaveBeenCalledTimes(1);
  });
  it("does not close or save when a displayed deadline expires", () => {
    const h = setup(local(21, 50));
    vi.setSystemTime(local(22, 0));
    fireEvent.click(screen.getByRole("button", { name: /今夜/ }));
    expect(h.onSnooze).not.toHaveBeenCalled();
    expect(h.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeVisible();
  });
  it("keeps relative one-hour selection click-relative", () => {
    const h = setup(local(21, 50));
    vi.setSystemTime(local(21, 55));
    fireEvent.click(screen.getByRole("button", { name: /1時間後/ }));
    expect(h.onSnooze).toHaveBeenCalledWith(3600000);
  });
  it("passes an absolute custom timestamp, even after waiting", () => {
    const h = setup(local(21, 50));
    fireEvent.change(screen.getByLabelText("カスタム日時"), {
      target: { value: "2026-12-23T22:00" },
    });
    vi.setSystemTime(local(21, 55));
    fireEvent.click(screen.getByRole("button", { name: "この日時までスヌーズ" }));
    expect(h.onSnooze).toHaveBeenCalledWith({ untilMs: local(22, 0).getTime() });
  });
});

describe("SnoozeModal and bulk operations", () => {
  it("does not clear selected articles when persistence rejects the choice", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(local(21, 50));
    const onBulkSnooze = vi.fn(() => false);
    const onClear = vi.fn();
    render(
      <BulkActionToolbar
        selectedIds={new Set(["a1", "a2"])}
        onBulkMarkRead={() => {}}
        onBulkSnooze={onBulkSnooze}
        onClear={onClear}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "選択した記事をまとめてスヌーズする" }));
    vi.setSystemTime(local(21, 55));
    fireEvent.click(screen.getByRole("button", { name: /今夜/ }));
    expect(onBulkSnooze).toHaveBeenCalledWith(["a1", "a2"], { untilMs: local(22, 0).getTime() });
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("alert")).toBeVisible();
  });
  it("clears once after accepting the same deadline for multiple articles", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(local(21, 50));
    const onBulkSnooze = vi.fn(() => true);
    const onClear = vi.fn();
    render(
      <BulkActionToolbar
        selectedIds={new Set(["a1", "a2"])}
        onBulkMarkRead={() => {}}
        onBulkSnooze={onBulkSnooze}
        onClear={onClear}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "選択した記事をまとめてスヌーズする" }));
    vi.setSystemTime(local(21, 55));
    fireEvent.click(screen.getByRole("button", { name: /今夜/ }));
    expect(onBulkSnooze).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("SnoozeModal local clock validation", () => {
  it("never moves a custom wall-clock selection into a different hour", () => {
    const h = setup(new Date(2027, 2, 13, 23, 55));
    const input = screen.getByLabelText("カスタム日時");
    fireEvent.change(input, { target: { value: "2027-03-14T02:30" } });
    const save = screen.getByRole("button", { name: "この日時までスヌーズ" });
    const intended = new Date(2027, 2, 14, 2, 30);
    if (intended.getHours() !== 2) {
      expect(save).toBeDisabled();
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("alert")).toHaveTextContent("存在しないローカル日時");
      fireEvent.click(save);
      expect(h.onSnooze).not.toHaveBeenCalled();
      expect(h.onClose).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: "2027-03-14T03:30" } });
      expect(save).not.toBeDisabled();
      fireEvent.click(save);
      expect(h.onSnooze).toHaveBeenCalledWith({ untilMs: new Date(2027, 2, 14, 3, 30).getTime() });
    } else {
      expect(save).not.toBeDisabled();
      fireEvent.click(save);
      expect(h.onSnooze).toHaveBeenCalledWith({ untilMs: intended.getTime() });
    }
  });
});

it.each([
  [10, 7, 1, "2027-11-07T01:30"],
  [9, 31, 2, "2027-10-31T02:30"],
] as const)(
  "requires an explicit occurrence when the local clock repeats (%s/%s)",
  (month, day, hour, value) => {
    const h = setup(new Date(2027, month, day - 1, 23, 55));
    const first = new Date(2027, month, day, hour, 30);
    const second = new Date(first.getTime() + 60 * 60 * 1000);
    const input = screen.getByLabelText("カスタム日時");
    fireEvent.change(input, { target: { value } });
    const save = screen.getByRole("button", { name: "この日時までスヌーズ" });
    if (second.getHours() === hour && second.getMinutes() === 30) {
      expect(save).toBeDisabled();
      const occurrence = screen.getByLabelText("同じ日時のどちらを使用するか");
      fireEvent.change(occurrence, { target: { value: String(second.getTime()) } });
      expect(save).not.toBeDisabled();
      fireEvent.click(save);
      expect(h.onSnooze).toHaveBeenCalledWith({ untilMs: second.getTime() });
    } else {
      expect(save).not.toBeDisabled();
      fireEvent.click(save);
      expect(h.onSnooze).toHaveBeenCalledWith({ untilMs: first.getTime() });
    }
  },
);

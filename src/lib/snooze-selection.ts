/** Relative durations keep their click-time semantics; calendar targets are absolute. */
export type SnoozeSelection = number | { untilMs: number };

/** The same deadline is saved atomically for every selected article. */
export type SnoozeAction = (ids: string | readonly string[], selection: SnoozeSelection) => boolean;

export function resolveSnoozeUntil(selection: SnoozeSelection, now = Date.now()): number | null {
  const until = typeof selection === "number" ? now + selection : selection.untilMs;
  return Number.isFinite(new Date(until).getTime()) && until > now ? until : null;
}

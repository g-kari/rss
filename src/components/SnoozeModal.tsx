"use client";

import { useMemo, useState } from "react";
import Modal from "./Modal";
import { resolveSnoozeUntil, type SnoozeSelection } from "../lib/snooze-selection";

interface SnoozeOption {
  label: string;
  sublabel: string;
  selection: SnoozeSelection;
}

function buildOptions(): SnoozeOption[] {
  const now = new Date();

  const tonight = new Date(now);
  tonight.setHours(22, 0, 0, 0);
  if (tonight <= now) tonight.setDate(tonight.getDate() + 1);

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);

  const nextMonday = new Date(now);
  const daysUntilMonday = (8 - nextMonday.getDay()) % 7 || 7;
  nextMonday.setDate(nextMonday.getDate() + daysUntilMonday);
  nextMonday.setHours(8, 0, 0, 0);

  return [
    {
      label: "1時間後",
      sublabel: formatTime(new Date(now.getTime() + 60 * 60 * 1000)),
      selection: 60 * 60 * 1000,
    },
    {
      label: "3時間後",
      sublabel: formatTime(new Date(now.getTime() + 3 * 60 * 60 * 1000)),
      selection: 3 * 60 * 60 * 1000,
    },
    {
      label: "今夜",
      sublabel: tonight.getDate() === now.getDate() ? formatTime(tonight) : formatDateTime(tonight),
      selection: { untilMs: tonight.getTime() },
    },
    {
      label: "明日の朝",
      sublabel: formatDateTime(tomorrow),
      selection: { untilMs: tomorrow.getTime() },
    },
    {
      label: "来週",
      sublabel: formatDateTime(nextMonday),
      selection: { untilMs: nextMonday.getTime() },
    },
  ];
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}

function formatDateTime(d: Date): string {
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  return `${d.getMonth() + 1}/${d.getDate()}(${weekdays[d.getDay()]}) ${formatTime(d)}`;
}

interface Props {
  articleTitle: string;
  onSnooze: (selection: SnoozeSelection) => boolean;
  onClose: () => void;
  /**
   * #748 / #981: snooze で article が DOM から消えた場合のフォーカス復元先。
   * Modal の returnFocusEl prop に渡すことで、unmount 時に確実にフォーカスが戻る (WCAG 2.4.3 Focus Order)。
   * 呼び出し元が snooze trigger 時に snapshot した安定 element を渡すこと。
   */
  returnFocusEl?: HTMLElement | null;
}

/**
 * `<input type="datetime-local">` の min 属性用に「現在時刻 (ローカル)」を
 * `YYYY-MM-DDTHH:mm` 形式で返す純粋関数。タイムゾーン情報は datetime-local が
 * ローカル前提なので含めない (`d.toISOString()` を使うと UTC にズレるため避ける)。
 */
function formatLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Find each instant that has the selected local wall-clock representation.
// A forward clock change has no matching instant; a backward change may have two.
function localDateTimeChoices(value: string): number[] {
  const date = new Date(value);
  const first = date.getTime();
  if (!Number.isFinite(first) || formatLocalDateTimeInput(date) !== value) return [];
  const offsets = new Set(
    [-24, 0, 24].map((hours) => new Date(first + hours * 3600000).getTimezoneOffset()),
  );
  const choices = [...offsets]
    .map((offset) => first + (offset - date.getTimezoneOffset()) * 60000)
    .filter((instant) => formatLocalDateTimeInput(new Date(instant)) === value);
  return [...new Set(choices)].sort((a, b) => a - b);
}

function offsetLabel(instant: number): string {
  const minutes = -new Date(instant).getTimezoneOffset();
  const pad = (n: number) => String(n).padStart(2, "0");
  const absolute = Math.abs(minutes);
  return `UTC${minutes < 0 ? "−" : "+"}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}

export default function SnoozeModal({ articleTitle, onSnooze, onClose, returnFocusEl }: Props) {
  const options = buildOptions();
  const [customDateTime, setCustomDateTime] = useState("");
  const [customOccurrence, setCustomOccurrence] = useState("");
  const [submitError, setSubmitError] = useState("");
  // min 属性 (datetime-local) を 1 度だけ計算して安定化 (毎 render の "now" 揺らぎ防止)
  const minDateTime = useMemo(() => formatLocalDateTimeInput(new Date()), []);
  const choices = localDateTimeChoices(customDateTime);
  const customTimeExists = choices.length > 0;
  const customUntilMs =
    choices.length === 1 ? choices[0]! : customOccurrence ? Number(customOccurrence) : NaN;
  const occurrenceRequired = choices.length > 1 && !choices.includes(customUntilMs);
  const customValid = choices.includes(customUntilMs) && customUntilMs > Date.now();

  function submit(selection: SnoozeSelection) {
    if (resolveSnoozeUntil(selection) === null) {
      setSubmitError("指定した日時を過ぎました。新しい日時を選んでください。");
      return;
    }
    if (!onSnooze(selection)) {
      setSubmitError("スヌーズできませんでした。記事と日時を確認してください。");
      return;
    }
    onClose();
  }

  return (
    <Modal
      title="スヌーズ"
      subtitle={articleTitle}
      onClose={onClose}
      width="sm:w-[320px]"
      returnFocusEl={returnFocusEl}
    >
      <div className="py-1">
        {options.map((opt) => (
          <button
            key={opt.label}
            type="button"
            onClick={() => submit(opt.selection)}
            className="w-full flex items-center justify-between px-4 py-2.5 max-md:min-h-[44px] lg:min-h-[24px] hover:bg-surface-hover transition-colors text-left"
          >
            <span className="text-[13px] text-text-strong">{opt.label}</span>
            <span className="text-[11px] text-text-muted tabular-nums">{opt.sublabel}</span>
          </button>
        ))}
        {submitError && (
          <p role="alert" className="px-4 py-2 text-[11px] text-error">
            {submitError}
          </p>
        )}
        <div className="border-t border-border-subtle mt-2 pt-3 px-4 pb-3 flex flex-col gap-2">
          <label className="text-[11px] text-text-muted tracking-wide" htmlFor="snooze-custom-dt">
            カスタム日時
          </label>
          <input
            id="snooze-custom-dt"
            type="datetime-local"
            value={customDateTime}
            min={minDateTime}
            onChange={(e) => {
              setCustomDateTime(e.target.value);
              setCustomOccurrence("");
              setSubmitError("");
            }}
            aria-invalid={customDateTime !== "" && !customValid}
            aria-describedby={
              customDateTime !== "" && !customValid ? "snooze-custom-error" : undefined
            }
            className="w-full px-2 py-1.5 text-[13px] bg-surface-subtle text-text-strong border border-border-default rounded-md focus:outline-none focus:border-ink"
          />
          {choices.length > 1 && (
            <>
              <label htmlFor="snooze-custom-occurrence" className="text-[11px] text-text-muted">
                同じ日時のどちらを使用するか
              </label>
              <select
                id="snooze-custom-occurrence"
                value={customOccurrence}
                onChange={(e) => {
                  setCustomOccurrence(e.target.value);
                  setSubmitError("");
                }}
                className="w-full px-2 py-1.5 text-[13px] bg-surface-subtle text-text-strong border border-border-default rounded-md focus:outline-none focus:border-ink"
              >
                <option value="">選択してください</option>
                {choices.map((instant, index) => (
                  <option key={instant} value={instant} disabled={instant <= Date.now()}>
                    {index + 1}回目 ({offsetLabel(instant)})
                  </option>
                ))}
              </select>
            </>
          )}
          {customDateTime !== "" && !customValid && (
            <p id="snooze-custom-error" role="alert" className="text-[11px] text-error">
              {!customTimeExists
                ? "存在しないローカル日時です。別の日時を指定してください。"
                : occurrenceRequired
                  ? "同じ日時が複数あります。使用する時刻を選んでください。"
                  : "過去の日時は指定できません"}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              if (customValid) submit({ untilMs: customUntilMs });
            }}
            disabled={!customValid}
            aria-describedby={
              customDateTime !== "" && !customValid ? "snooze-custom-error" : undefined
            }
            className="w-full px-3 py-1.5 max-md:min-h-[44px] lg:min-h-[24px] text-[12px] bg-ink text-ink-text rounded-md hover:bg-ink-hover disabled:bg-surface-subtle disabled:text-text-faint transition-colors"
          >
            この日時までスヌーズ
          </button>
        </div>
      </div>
    </Modal>
  );
}

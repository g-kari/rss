"use client";

import { useCallback, useMemo } from "react";
import type { SnoozeAction, SnoozeSelection } from "../lib/snooze-selection";
import type { Article } from "../types";

interface ToastApi {
  info: (msg: string) => void;
}

interface UseSnoozeHandlerOptions {
  snoozeTargetId: string | null;
  articles: Article[];
  filtered: Article[];
  snoozeArticle: SnoozeAction;
  setSelectedArticle: (a: Article | null) => void;
  toast: ToastApi;
}

interface SnoozeHandlerState {
  /** スヌーズ対象記事のタイトル (UI モーダル表示用、対象なしなら空文字) */
  snoozeArticleTitle: string;
  /** スヌーズを実行: 既読化マーク + toast + 次記事へ自動遷移 */
  handleSnooze: (selection: SnoozeSelection) => boolean;
}

/**
 * スヌーズ実行ハンドラと表示用記事タイトルを集約する hook (#650 Step 1c)。
 *
 * 元 `App.tsx` の handleSnooze + snoozeArticleTitle を切り出し。
 * スヌーズ後の「次記事自動遷移」は filtered 配列での隣接記事を選択する。
 */
export function useSnoozeHandler({
  snoozeTargetId,
  articles,
  filtered,
  snoozeArticle,
  setSelectedArticle,
  toast,
}: UseSnoozeHandlerOptions): SnoozeHandlerState {
  const snoozeArticleTitle = useMemo(
    () => (snoozeTargetId ? (articles.find((a) => a.id === snoozeTargetId)?.title ?? "") : ""),
    [snoozeTargetId, articles],
  );

  const handleSnooze = useCallback(
    (selection: SnoozeSelection) => {
      if (!snoozeTargetId || !articles.some((a) => a.id === snoozeTargetId)) return false;
      if (!snoozeArticle(snoozeTargetId, selection)) return false;
      if (typeof selection === "number") {
        const hours = Math.round(selection / (60 * 60 * 1000));
        toast.info(hours < 24 ? `${hours}時間スヌーズ` : "スヌーズ設定");
      } else {
        toast.info(
          `${new Date(selection.untilMs).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} までスヌーズ`,
        );
      }
      const idx = filtered.findIndex((a) => a.id === snoozeTargetId);
      const next = idx >= 0 ? filtered[idx + 1] : undefined;
      if (next) setSelectedArticle(next);
      return true;
    },
    [snoozeTargetId, snoozeArticle, toast, articles, filtered, setSelectedArticle],
  );

  return { snoozeArticleTitle, handleSnooze };
}

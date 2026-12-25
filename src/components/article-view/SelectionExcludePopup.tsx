import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { KeywordFilter } from "../../types";
import { usePopupLock } from "../../hooks/usePopupLock";
import { useMenuKeyboard } from "../../hooks/useMenuKeyboard";
import { useToast } from "@/contexts/ToastContext";
import { useArticleFilter } from "@/contexts/ArticleFilterContext";
import { isAbortError } from "../../lib/fetch";
import { devError } from "../../lib/dev-log";
import { escapeMarkdownDestination } from "../../lib/export-shared";
import {
  computeSelectionPopupLayout,
  type SelectionPopupLayout,
} from "../../lib/selection-popup-position";

const MAX_SELECTION_LENGTH = 100;

export interface SelectionPopupState {
  /** 選択範囲の水平中央 (px、viewport 座標) */
  x: number;
  /** 選択範囲の上端 (px、viewport 座標) */
  top: number;
  /** 選択範囲の下端 (px、viewport 座標) */
  bottom: number;
  text: string;
}

/** 記事本文エリア内のテキスト選択を検知してポップアップ表示用の状態を返す */
export function useSelectionExclude(containerRef: RefObject<HTMLElement | null>) {
  const [popup, setPopup] = useState<SelectionPopupState | null>(null);

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    function checkSelection() {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        setPopup(null);
        return;
      }
      const text = sel.toString().trim();
      if (!text || text.length > MAX_SELECTION_LENGTH) {
        setPopup(null);
        return;
      }
      const range = sel.getRangeAt(0);
      if (!containerRef.current?.contains(range.commonAncestorContainer)) {
        setPopup(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      setPopup({
        x: rect.left + rect.width / 2,
        top: rect.top,
        bottom: rect.bottom,
        text,
      });
    }

    // PC: pointerup で即時評価（debounce をキャンセルして二重発火を防ぐ）
    function handlePointerUp() {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      checkSelection();
    }

    // スマホ: 長押し選択ハンドル操作中は pointerup が発火しないため
    // selectionchange をデバウンスして選択確定後に評価する
    function handleSelectionChange() {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(checkSelection, 150);
    }

    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("selectionchange", handleSelectionChange);
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [containerRef]);

  const clearPopup = useCallback(() => {
    setPopup(null);
    window.getSelection()?.removeAllRanges();
  }, []);

  return { popup, clearPopup };
}

interface Props {
  popup: SelectionPopupState;
  article: { title: string; link: string };
  globalFilter?: KeywordFilter | null;
  onSaveGlobalFilter?: (filter: KeywordFilter | null) => void;
  onClose: () => void;
}

export default function SelectionExcludePopup({
  popup,
  article,
  globalFilter,
  onSaveGlobalFilter,
  onClose,
}: Props) {
  usePopupLock();
  const toast = useToast();
  // #1148: 選択語で検索 menuitem 用。`ArticleFilterContext` 経由で `updateQuery` を取得して
  // prop chain を回避 (`ArticleHeaderMeta` の onSetQuery 経由 chip と同じ最終 effect だが、
  // context 経由で touch を 1 file に抑える軽量設計)。
  const { updateQuery } = useArticleFilter();
  const displayText = popup.text.length > 24 ? `${popup.text.slice(0, 24)}…` : popup.text;

  // #864 案 A: canonical な useMenuKeyboard helper に移行 (ArticleContextMenu / ShareMenu /
  // FilterMenu と同 pattern)。Tab cycle / Arrow ナビ / Home / End / Escape を一括導入 (a11y 改善)。
  // useMenuKeyboard は requestAnimationFrame で先頭 menuitem に focus、Escape で setOpen(false)
  // + btnRef.current?.focus() を実行する。本 popup には trigger button が存在しないため、
  // btnRef はダミー (no-op) を渡し、close 時の focus 復元は returnFocusRef 経由の cleanup
  // useEffect で「popup 出現直前の active element」へ戻す (button へではなく)。
  const dummyBtnRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const { menuRef, handleKeyDown } = useMenuKeyboard(true, (_v: boolean) => onClose(), dummyBtnRef);

  // #1089: popup を実測して viewport 内にクランプする。初回 render で box を測り、
  // computeSelectionPopupLayout で left / top / placement を決定する (測定前は不可視で flicker 防止)。
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [layout, setLayout] = useState<SelectionPopupLayout | null>(null);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    setLayout(
      computeSelectionPopupLayout({
        anchorX: popup.x,
        selectionTop: popup.top,
        selectionBottom: popup.bottom,
        popupWidth: rect.width,
        popupHeight: rect.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      }),
    );
  }, [popup.x, popup.top, popup.bottom, popup.text]);

  useEffect(() => {
    // popup 出現時の active element を記憶しておき close 時に focus 復元
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    return () => {
      // ref で保存した element が DOM 上に残っていれば focus 復元
      const el = returnFocusRef.current;
      if (el && typeof el.focus === "function" && document.contains(el)) {
        el.focus({ preventScroll: true });
      }
    };
  }, []);

  function doCopyQuote(e: { preventDefault: () => void }) {
    e.preventDefault();
    const destination = escapeMarkdownDestination(article.link);
    const quote = `> ${popup.text.replace(/\n/g, "\n> ")}\n\n— [${article.title}](${destination})`;
    navigator.clipboard
      .writeText(quote)
      .then(() => toast.success("引用をコピーしました"))
      .catch((err) => {
        if (isAbortError(err)) return;
        devError("[SelectionExcludePopup] doCopyQuote clipboard.writeText failed", err);
        toast.error("コピーに失敗しました");
      });
    onClose();
  }

  function doExclude(e: { preventDefault: () => void }) {
    e.preventDefault(); // 選択を維持しつつボタン押下
    const existing = globalFilter?.exclude ?? [];
    if (existing.includes(popup.text)) {
      toast.info("既にグローバル除外キーワードに登録されています");
    } else {
      onSaveGlobalFilter?.({
        include: globalFilter?.include ?? [],
        exclude: [...existing, popup.text],
        matchCategories: globalFilter?.matchCategories,
      });
      toast.success(`「${displayText}」をグローバル除外に追加しました`);
    }
    onClose();
  }

  function doSearch(e: { preventDefault: () => void }) {
    e.preventDefault();
    updateQuery(popup.text);
    toast.info(`「${displayText}」で検索`);
    onClose();
  }

  return (
    // #850: role="dialog" + aria-modal="false" 矛盾解消で canonical role="menu" + role="menuitem"
    // パターンに統一 (ArticleContextMenu / ShareMenu / FilterMenu と同じ pattern)。
    // 選択 popup は 1〜2 ボタンの一時メニュー的 UI、modal でなく menu が WAI-ARIA Authoring Practices に整合。
    <div
      ref={menuRef}
      role="menu"
      aria-label="テキスト選択メニュー"
      onKeyDown={handleKeyDown}
      className="fixed z-50 pointer-events-none"
      style={{
        left: layout?.left ?? popup.x,
        top: layout?.top ?? popup.top,
        // 測定前は不可視にして領域外 flash を防ぐ
        visibility: layout ? "visible" : "hidden",
      }}
    >
      <div ref={boxRef} className="pointer-events-auto">
        {/* below 配置時は box の上に上向き三角 */}
        {layout?.placement === "below" && (
          <div className="flex justify-center -mb-px">
            <div className="w-2 h-2 bg-surface-elevated border-l border-t border-border-default rotate-45 translate-y-1" />
          </div>
        )}
        <div className="bg-surface-elevated border border-border-default rounded-lg shadow-lg overflow-hidden">
          <button
            role="menuitem"
            type="button"
            onMouseDown={doCopyQuote}
            onTouchEnd={doCopyQuote}
            onClick={doCopyQuote}
            className="flex items-center gap-1.5 px-3 py-2 text-[12px] text-text-default hover:bg-surface-subtle focus:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink transition-colors whitespace-nowrap w-full"
          >
            <svg
              aria-hidden="true"
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="flex-shrink-0 text-text-muted"
            >
              <path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z" />
              <path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z" />
            </svg>
            <span>引用をコピー</span>
          </button>
          <div className="border-t border-border-subtle" />
          <button
            role="menuitem"
            type="button"
            onMouseDown={doSearch}
            onTouchEnd={doSearch}
            onClick={doSearch}
            className="flex items-center gap-1.5 px-3 py-2 text-[12px] text-text-default hover:bg-surface-subtle focus:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink transition-colors whitespace-nowrap w-full"
          >
            <svg
              aria-hidden="true"
              width="10"
              height="10"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="flex-shrink-0 text-text-muted"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.35-4.35" />
            </svg>
            <span>「{displayText}」で検索</span>
          </button>
          {onSaveGlobalFilter && (
            <>
              <div className="border-t border-border-subtle" />
              <button
                role="menuitem"
                type="button"
                onMouseDown={doExclude}
                onTouchEnd={doExclude}
                onClick={doExclude}
                className="flex items-center gap-1.5 px-3 py-2 text-[12px] text-text-default hover:bg-surface-subtle focus:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink transition-colors whitespace-nowrap w-full"
              >
                <svg
                  aria-hidden="true"
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="flex-shrink-0 text-text-muted"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
                <span>「{displayText}」を除外</span>
              </button>
            </>
          )}
        </div>
        {/* above 配置時 (測定前含む) は box の下に下向き三角 */}
        {(layout?.placement ?? "above") === "above" && (
          <div className="flex justify-center -mt-px">
            <div className="w-2 h-2 bg-surface-elevated border-r border-b border-border-default rotate-45 -translate-y-1" />
          </div>
        )}
      </div>
    </div>
  );
}

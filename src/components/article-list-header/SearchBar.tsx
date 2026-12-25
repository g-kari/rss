"use client";

import {
  useState,
  useCallback,
  useRef,
  useMemo,
  useEffect,
  Fragment,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { useArticleFilter } from "../../contexts/ArticleFilterContext";
import { useSearchHistory } from "../../hooks/useSearchHistory";
import { useFullTextSearch } from "../../hooks/useFullTextSearch";
import { usePopupLock } from "../../hooks/usePopupLock";

// listbox に並べる候補項目の型。saved (保存済み検索) と history (履歴)
// の 2 source を kind で区別し、候補の ID / クエリで選択を保持する。
const NO_SUGGESTION = -1;

type SuggestionItem =
  | { kind: "saved"; id: string; name: string; query: string }
  | { kind: "history"; query: string };

function suggestionKey(item: SuggestionItem): string {
  return item.kind === "saved" ? `s:${item.id}` : `h:${item.query}`;
}

export default function SearchBar() {
  const { rawQuery, updateQuery, searchRef } = useArticleFilter();

  const { history, addToHistory, removeFromHistory } = useSearchHistory();
  const [showHistory, setShowHistory] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const [savingSearch, setSavingSearch] = useState<{ name: string; query: string } | null>(null);
  const saveNameInputRef = useRef<HTMLInputElement>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const { savedSearches, save: saveSearch, removeSaved, storageError } = useFullTextSearch();
  const isSavingSearch = savingSearch !== null;
  // The naming editor owns Escape before capture-phase reader focus shortcuts.
  usePopupLock(isSavingSearch);

  // Native ancestor isolation also works with Next's document-level React delegation.
  // The reader's global Space shortcut must not cancel native Save/Cancel activation.
  useEffect(() => {
    const container = searchContainerRef.current;
    if (!container) return;
    const keepButtonSpace = (event: globalThis.KeyboardEvent) => {
      if (event.key === " " && event.target instanceof HTMLButtonElement) event.stopPropagation();
    };
    container.addEventListener("keydown", keepButtonSpace);
    return () => container.removeEventListener("keydown", keepButtonSpace);
  }, []);

  // Select only on opening, not on each name edit. No delayed focus can outlive dismissal.
  useEffect(() => {
    if (isSavingSearch) {
      saveNameInputRef.current?.focus();
      saveNameInputRef.current?.select();
    }
  }, [isSavingSearch]);

  // A newer filter must never be saved under the abandoned editor's name.
  useEffect(() => {
    if (savingSearch && savingSearch.query !== rawQuery.trim()) setSavingSearch(null);
  }, [rawQuery, savingSearch]);

  const closeSaveEditor = useCallback(() => {
    setSavingSearch(null);
    searchRef.current?.focus();
    setShowHistory(false);
  }, [searchRef]);

  // saved → history の順で flatten。表示位置は現在の配列から計算する。
  const items = useMemo<SuggestionItem[]>(
    () => [
      ...savedSearches.map((s) => ({
        kind: "saved" as const,
        id: s.id,
        name: s.name,
        query: s.query,
      })),
      ...history.map((q) => ({ kind: "history" as const, query: q })),
    ],
    [savedSearches, history],
  );

  // Derive the current row by identity on every render, not by its previous
  // position. A removed selection must not apply/delete a replacement row.
  const cursor =
    selectedKey === null
      ? NO_SUGGESTION
      : items.findIndex((item) => suggestionKey(item) === selectedKey);
  useEffect(() => {
    if (selectedKey !== null && (!showHistory || cursor === NO_SUGGESTION)) setSelectedKey(null);
  }, [cursor, selectedKey, showHistory]);

  // ハイライト中の option を viewport 内に保つ (FeedQuickSwitchModal 同パターン)。
  useEffect(() => {
    if (!showHistory || cursor === NO_SUGGESTION) return;
    const el = listboxRef.current?.querySelector<HTMLElement>(`#search-suggestion-${cursor}`);
    el?.scrollIntoView({ block: "nearest" });
  }, [cursor, showHistory]);

  const handleSearchBlur = useCallback((e: FocusEvent) => {
    if (!searchContainerRef.current?.contains(e.relatedTarget as Node)) {
      setShowHistory(false);
    }
  }, []);

  const applyHistoryItem = useCallback(
    (q: string) => {
      updateQuery(q);
      addToHistory(q);
      setShowHistory(false);
      searchRef.current?.focus();
    },
    [updateQuery, addToHistory, searchRef],
  );

  const listboxOpen = showHistory && items.length > 0;

  const handleSearchKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      // IME owns candidate navigation/confirmation, including Safari's keyCode 229 fallback.
      // Leave its native event alone and never apply, dismiss, record or delete our suggestions.
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        // dropdown が開いていれば閉じるだけ、閉じていれば query を clear + blur (旧挙動)。
        if (showHistory) {
          e.preventDefault(); // type=search の native Escape clear より候補の終了を優先。
          setShowHistory(false);
        } else {
          updateQuery("");
          searchRef.current?.blur();
        }
        return;
      }
      if (listboxOpen) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedKey(suggestionKey(items[cursor < items.length - 1 ? cursor + 1 : 0]));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedKey(suggestionKey(items[cursor > 0 ? cursor - 1 : items.length - 1]));
          return;
        }
        if (e.key === "Home") {
          e.preventDefault();
          setSelectedKey(suggestionKey(items[0]));
          return;
        }
        if (e.key === "End") {
          e.preventDefault();
          setSelectedKey(suggestionKey(items[items.length - 1]));
          return;
        }
        if (e.key === "Enter") {
          const item = items[cursor];
          if (item) {
            e.preventDefault();
            applyHistoryItem(item.query);
            return;
          }
        }
        // Shift+Delete でハイライト中の候補を削除 (WCAG 2.1.1: マウス hover の
        // 削除アイコンと等価のキーボード操作。Chrome / Firefox のオートコンプリート
        // 候補削除と同 convention。Shift 併用で text 編集の Delete と衝突回避)。
        if (e.key === "Delete" && e.shiftKey) {
          const item = items[cursor];
          if (item) {
            e.preventDefault();
            if (item.kind === "saved") {
              removeSaved(item.id);
            } else {
              removeFromHistory(item.query);
            }
            return;
          }
        }
      }
      if (e.key === "Enter" && rawQuery.trim().length >= 2) {
        addToHistory(rawQuery.trim());
        setShowHistory(false);
      }
    },
    [
      rawQuery,
      updateQuery,
      addToHistory,
      searchRef,
      showHistory,
      listboxOpen,
      items,
      cursor,
      applyHistoryItem,
      removeSaved,
      removeFromHistory,
    ],
  );

  const activeDescendantId =
    listboxOpen && cursor >= 0 && cursor < items.length ? `search-suggestion-${cursor}` : undefined;
  const savedCount = savedSearches.length;

  return (
    <div className="relative px-3 pb-2.5" ref={searchContainerRef} onBlur={handleSearchBlur}>
      <label htmlFor="article-search" className="sr-only">
        検索
      </label>
      <input
        id="article-search"
        ref={searchRef}
        type="search"
        inputMode="search"
        placeholder="検索... (/ でフォーカス、title:foo OR -bar 等)"
        value={rawQuery}
        onChange={(e) => {
          // Editing the query cancels the active suggestion, but keeps the list
          // available for an explicit Arrow/Home/End or pointer selection.
          setSelectedKey(null);
          updateQuery(e.target.value);
        }}
        onKeyDown={handleSearchKeyDown}
        onFocus={() => {
          if (!showHistory && items.length > 0) {
            setSelectedKey(suggestionKey(items[0]));
            setShowHistory(true);
          }
        }}
        // WAI-ARIA combobox pattern: input を combobox として宣言し、
        // listbox を aria-controls で関連付け、現在ハイライト中の option を
        // aria-activedescendant で screen reader に通知する (FeedQuickSwitchModal 同パターン)。
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listboxOpen}
        aria-haspopup="listbox"
        aria-controls={listboxOpen ? "search-suggestion-listbox" : undefined}
        aria-activedescendant={activeDescendantId}
        className="w-full text-[12px] bg-surface-base border border-border-default rounded-lg pl-2.5 pr-9 py-1.5 text-text-strong placeholder-text-faint outline-none focus:border-text-muted transition-colors duration-200"
      />
      {rawQuery.trim().length >= 2 && savingSearch === null && (
        <button
          type="button"
          onClick={() => {
            const query = rawQuery.trim();
            setShowHistory(false);
            setSavingSearch({ name: query, query });
          }}
          className="absolute right-5 top-1/2 -translate-y-1/2 text-meta text-text-muted hover:text-text-strong transition-colors px-1.5 py-0.5"
          title="この検索条件を保存"
        >
          保存
        </button>
      )}
      {savingSearch !== null && (
        <form
          aria-label="検索条件を保存"
          className="absolute left-0 right-0 top-full mt-1 z-30 flex items-center gap-1 bg-surface-elevated border border-border-default rounded-lg px-2 py-1.5 shadow-lg"
          onSubmit={(e) => {
            e.preventDefault();
            if (!savingSearch.name.trim() || savingSearch.query !== rawQuery.trim()) return;
            if (saveSearch(savingSearch.name.trim(), savingSearch.query) !== false)
              closeSaveEditor();
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setSavingSearch(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              closeSaveEditor();
            }
          }}
        >
          <input
            ref={saveNameInputRef}
            type="text"
            value={savingSearch.name}
            onChange={(e) => setSavingSearch({ ...savingSearch, name: e.target.value })}
            placeholder="保存名を入力"
            aria-label="検索を保存するための名前"
            className="min-w-0 flex-1 text-[11px] bg-transparent outline-none text-text-strong placeholder-text-faint"
            onKeyDown={(e) => {
              // Confirming IME composition is not a request to save the search.
              if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229))
                e.preventDefault();
            }}
          />
          <button
            type="submit"
            disabled={!savingSearch.name.trim()}
            // Safari mouse clicks can blur to null before click. Keep the editor mounted;
            // saving still happens only on submit, never on pointer press.
            onMouseDown={(e) => e.preventDefault()}
            className="text-meta px-2 py-0.5 bg-ink text-ink-text rounded-md hover:bg-ink-hover transition-colors flex-shrink-0 disabled:opacity-50"
          >
            保存
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={closeSaveEditor}
            className="text-meta px-2 py-0.5 text-text-muted hover:text-text-strong transition-colors flex-shrink-0"
          >
            キャンセル
          </button>
        </form>
      )}
      {storageError && (
        <p role="alert" className="mt-1 text-meta text-text-muted">
          {storageError}
        </p>
      )}
      {listboxOpen && (
        // WAI-ARIA listbox: option は listbox の直接子である必要がある (ui-rendering.md 規範)。
        // semantic HTML (div) + ARIA role (listbox) を直交させ、ownership chain を
        // <button role="option"> 直配置で確立する (FeedQuickSwitchModal 同パターン)。
        // セクションラベル (保存済み / 履歴) は role="presentation" で ARIA tree から除外し
        // listbox → option の親子関係を切らない。削除アイコンは <button> の中に置けないため
        // role="presentation" の span に onMouseDown を載せて option クリックと区別する。
        <div
          ref={listboxRef}
          id="search-suggestion-listbox"
          role="listbox"
          aria-label="検索候補"
          className="absolute z-20 left-0 right-0 mt-1 bg-surface-elevated border border-border-default rounded-lg shadow-lg overflow-hidden max-h-80 overflow-y-auto"
        >
          {savedCount > 0 && (
            <div
              role="presentation"
              className="px-2.5 pt-1.5 pb-1 text-meta font-medium tracking-[0.25em] uppercase text-text-muted"
            >
              保存済み
            </div>
          )}
          {items.map((item, i) => {
            const isActive = i === cursor;
            const optionId = `search-suggestion-${i}`;
            // history の先頭 (= saved の直後) に区切りラベルを挟む。
            const isHistorySectionStart =
              item.kind === "history" && savedCount > 0 && i === savedCount;
            const removeLabel = item.kind === "saved" ? "保存検索を削除" : "履歴から削除";
            return (
              <Fragment key={suggestionKey(item)}>
                {isHistorySectionStart && (
                  <div
                    role="presentation"
                    className="border-t border-border-subtle mt-1 px-2.5 pt-1.5 pb-1 text-meta font-medium tracking-[0.25em] uppercase text-text-muted"
                  >
                    履歴
                  </div>
                )}
                <button
                  id={optionId}
                  role="option"
                  aria-selected={isActive}
                  type="button"
                  tabIndex={-1}
                  className={`group w-full flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-left cursor-pointer ${
                    isActive ? "bg-surface-subtle" : "hover:bg-surface-hover"
                  }`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyHistoryItem(item.query);
                  }}
                  onMouseEnter={() => setSelectedKey(suggestionKey(item))}
                  title={item.kind === "saved" ? item.query : undefined}
                >
                  <span className="flex items-center gap-1.5 flex-1 min-w-0">
                    {item.kind === "saved" ? (
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 12 12"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="text-bookmark flex-shrink-0"
                      >
                        <path d="M3 1.5h6v9l-3-2-3 2z" />
                      </svg>
                    ) : (
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 12 12"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="text-text-faint flex-shrink-0"
                      >
                        <circle cx="5" cy="5" r="3.5" />
                        <path d="M8 8l2.5 2.5" />
                      </svg>
                    )}
                    <span className="text-[11px] text-text-default truncate">
                      {item.kind === "saved" ? item.name : item.query}
                    </span>
                  </span>
                  {/* nested <button> は HTML5 spec で非推奨 (interactive content nesting)。
                      role="presentation" の span に onMouseDown を載せ、option クリックと
                      区別する。stopPropagation で親 button の onMouseDown を発火させない。
                      キーボード操作は input の Shift+Delete で等価提供 (WCAG 2.1.1、handleSearchKeyDown)。 */}
                  <span
                    role="presentation"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (item.kind === "saved") {
                        removeSaved(item.id);
                      } else {
                        removeFromHistory(item.query);
                      }
                    }}
                    aria-label={removeLabel}
                    title={removeLabel}
                    className="opacity-0 group-hover:opacity-100 w-4 h-4 inline-flex items-center justify-center rounded text-text-faint hover:text-text-muted transition-opacity flex-shrink-0"
                  >
                    <svg
                      aria-hidden="true"
                      width="8"
                      height="8"
                      viewBox="0 0 8 8"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    >
                      <path d="M1 1l6 6M7 1L1 7" />
                    </svg>
                  </span>
                </button>
              </Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}

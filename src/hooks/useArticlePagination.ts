import {
  useEffect,
  useState,
  useCallback,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Article } from "../types";
import { useSyncedRef } from "./useSyncedRef";
import {
  shouldLoadMore,
  cooldownRemainingMs,
  DEFAULT_LOADMORE_COOLDOWN_MS,
} from "../lib/loadmore-cooldown";

/** デフォルトの 1 ページ件数 (`useFilteredArticles` 経由で UserSettings の値を渡すと上書き) */
const DEFAULT_PAGE_SIZE = 50;

/** sentinel の最寄り scrollable ancestor (`overflow-y: auto/scroll`) を遡って探す */
/**
 * NOTE: `src/lib/tts-scroll.ts#findScrollableAncestor` と signature 同じだが semantics 違い。
 * lib 版は `document.scrollingElement` fallback を持つ (SSR-safe) が、本 hook では
 * **scrollable な祖先が見つからない場合は null** を返す strict 版を使う。
 *
 * 理由: lib 版の fallback を使うと IntersectionObserver の root が body になり、
 * 末尾 sentinel が intersect=true で常時固定される罠が再発する
 * (#772 cycle 82 / `.claude/rules/react-effect-patterns.md` 派生「scrollContainer
 * 末尾 sentinel + IO root=null は intersect=true で常時固定される罠」参照)。
 *
 * 統合せず両方残すのは意図的 — lib 版は TTS 自動 scroll の SSR-safe fallback 用、
 * hook 版は IO root を確実に scrollable element に限定する用途で、semantics 差が必要。
 */
function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let parent: HTMLElement | null = el?.parentElement ?? null;
  while (parent && parent !== document.body) {
    const overflowY = window.getComputedStyle(parent).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return parent;
    parent = parent.parentElement;
  }
  return null;
}

/**
 * 記事一覧のページネーション (sentinel + IntersectionObserver による無限スクロール + secondary viewport check による fill-viewport cascade) を提供する hook。
 * @param filtered - フィルター済記事配列
 * @param page - 現在のページ番号 (1 始まり)
 * @param setPage - ページ番号 setter
 * @param pageSize - 1 ページの記事数 (default `DEFAULT_PAGE_SIZE`)
 * @returns `{ visible, hasMore, loadMore, sentinelRef }` 表示対象 + ロード state + sentinel callback ref
 */
export function useArticlePagination(
  filtered: Article[],
  page: number,
  setPage: Dispatch<SetStateAction<number>>,
  pageSize: number = DEFAULT_PAGE_SIZE,
) {
  // #773 残問題対応: loadMore cooldown ref + shouldLoadMore guard。
  // 大量画像展開時の IO sentinel 出入り + secondary cascade effect 連発で
  // scroll が一気に末尾まで進む / 無限ロード する症状を構造的に防ぐ。
  // 1000ms 以内の連続 loadMore は抑止 (#773 案 A、loadmore-cooldown.ts spec で網羅)。
  const lastLoadAtRef = useRef(0);

  const loadMore = useCallback(() => {
    if (!shouldLoadMore(Date.now(), lastLoadAtRef.current, DEFAULT_LOADMORE_COOLDOWN_MS)) {
      return;
    }
    lastLoadAtRef.current = Date.now();
    setPage((p) => p + 1);
  }, [setPage]);

  // #772: 過去の `notifyArticlesAdded` は `serverLoadCount` state を bump して
  // `setPage(prev => Math.ceil(filtered.length / pageSize))` の自動進行 effect を駆動していたが、
  // フィルター解除/小 pageSize 設定でサーバー読込後に全件一括表示を引き起こすため effect を削除済。
  // サーバー読込後の secondary viewport check は filtered 再 render 経由で
  // visible.length / hasMore の変化を検知して自然に発火するため、本 callback は no-op で API のみ維持。
  // useFeedPagination の呼び出し側互換 + 将来の re-introduction 余地を残すため残置。
  const notifyArticlesAdded = useCallback(() => {
    // intentionally no-op (see comment above)
  }, []);

  const visible = filtered.slice(0, page * pageSize);
  const hasMore = visible.length < filtered.length;

  // #772 Symptom 2 真因: 旧実装は `useRef<HTMLDivElement>(null)` + `useEffect([])` で
  // IO を attach していたが、AppShell の初回 render (authentication loading 中)
  // で `useArticlePagination` が呼ばれた時点で ArticleList はまだ JSX を返しておらず
  // sentinel DOM が存在しない → `useEffect([])` は `sentinelRef.current === null` で
  // 早期 return → IO が attach 不能のまま終わる罠。
  // 後の visible.length 変化で secondary effect は再発火するが、IO は再 attach されない。
  // callback ref + useState パターンに変更して、DOM 取得タイミングで state 更新 → effect 再評価 →
  // IO を確実に attach できる構造に直す。
  const [sentinelEl, setSentinelEl] = useState<HTMLDivElement | null>(null);
  const sentinelRef = useCallback((el: HTMLDivElement | null) => {
    setSentinelEl(el);
  }, []);
  const loadMoreRef = useSyncedRef(loadMore);
  const hasMoreRef = useSyncedRef(hasMore);

  // sentinel-based IntersectionObserver でスクロール時に loadMore を発火させる。
  //
  // #772 cascade overshoot 対策: 旧実装は `root: null` (window viewport) + `rootMargin: "600px"`
  // を使っていた。sentinel は scrollContainer 末尾に配置されており、scrollContainer の
  // clientHeight + sentinel.h-32 (128px) がほぼ scrollContainer 全体を覆うため、scroll 位置に
  // 関わらず sentinel が常時 window viewport 内に留まる → IO が連続 intersecting=true で
  // transition 不能 → cascade が secondary effect で永久連鎖 → 全件 burst になる。
  //
  // root を **scrollable ancestor** に変更すると、IO は sentinel が scrollContainer の
  // viewport (clientHeight 領域) を出入りする transition を検出する。
  // sentinel が scrollContainer の viewport 内に入る瞬間 (= 「下端付近までスクロール」) のみ
  // loadMore 1 回発火 → 過剰 cascade を構造的に防止する。
  //
  // rootMargin=0px で「実際に viewport に触れた瞬間」のみ発火 (preload なし)。
  // ユーザー仕様: 「スクロールで pageSize ずつ追加」(#771) と一致する控えめ挙動。
  useEffect(() => {
    if (!sentinelEl) return;
    const scrollRoot = findScrollableAncestor(sentinelEl);
    let disposed = false;
    let intersecting = false;
    let retryId: ReturnType<typeof setTimeout> | null = null;
    const cancelRetry = () => {
      if (retryId !== null) clearTimeout(retryId);
      retryId = null;
    };
    // Scroll による進入が cooldown 中でも、viewport に留まれば遷移は再通知されない。
    // その進入だけを保留し、退出・observer 交換・別経路の loadMore で無効化する。
    const attempt = (blockedAt: number) => {
      if (disposed || !intersecting || !hasMoreRef.current) return;
      if (lastLoadAtRef.current !== blockedAt) return;
      const remaining = cooldownRemainingMs(Date.now(), blockedAt);
      if (remaining === 0) {
        loadMoreRef.current();
      } else {
        retryId = setTimeout(() => {
          retryId = null;
          attempt(blockedAt);
        }, remaining + 16);
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (disposed) return;
        // The queue can contain an exit and re-entry in one callback (W3C
        // Intersection Observer §3.2.5–6). Remember every transition, but load
        // at most once and only if the sentinel is still intersecting at the end.
        let changed = false;
        for (const entry of entries) {
          if (entry.isIntersecting === intersecting) continue;
          intersecting = entry.isIntersecting;
          changed = true;
        }
        if (!changed) return;
        cancelRetry();
        if (intersecting) attempt(lastLoadAtRef.current);
      },
      // scrollable ancestor が見つからなければ window viewport にフォールバック
      { root: scrollRoot, rootMargin: "0px" },
    );
    observer.observe(sentinelEl);
    return () => {
      disposed = true;
      cancelRetry();
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadMoreRef・hasMoreRef は useSyncedRef の安定参照
  }, [sentinelEl]);

  // #772: 初回ロード + filter cycle 時に「scrollContainer のコンテンツが viewport を埋めていない」
  // (= `scrollHeight <= clientHeight`) ケースで auto-cascade して viewport を埋める effect。
  //
  // 旧実装は `rect.top < window.innerHeight + 600` で常に true 判定 (sentinel が window viewport
  // 内に留まるため) → 過剰 cascade で全件 burst していた。
  //
  // 修正: `scrollContainer.scrollHeight <= scrollContainer.clientHeight` の `isContentShort`
  // 条件に限定して、コンテンツが viewport を埋めるまで cascade。scrollable になった時点で停止し、
  // 以降は IO (sentinel viewport 出入り transition) のみが loadMore を発火する設計。
  //
  // filter cycle で visible.length が同値 (10→10) でも `filtered.length` 変動で再評価され、
  // filter 切替後の cascade を担保する。
  // #1085: cooldown と cascade の deadlock 解消。
  // 旧実装は `loadMoreRef.current()` を呼ぶだけで、#773 cooldown (1000ms) に抑止されると
  // `setPage` が呼ばれず `visible.length` が変わらない → deps 不変で effect が再発火しない →
  // pageSize 小 + 短い viewport で under-fill のまま停止する罠があった。
  // cooldown で抑止されたら「諦める」代わりに残り cooldown 時間後に retry をスケジュールする。
  // shouldLoadMore は壊さない (cooldown を bypass せず待つだけ) ため #773 の burst 防止
  // (1000ms に最大 1 回) は維持される。loadMore が実際に発火すれば setPage → visible.length
  // 変化 → effect 再発火で cleanup され、次の effect 実行が cascade を継続する。
  useEffect(() => {
    if (!hasMore) return;
    if (!sentinelEl) return;
    const scrollRoot = findScrollableAncestor(sentinelEl);
    if (!scrollRoot) return;
    let retryId: ReturnType<typeof setTimeout> | null = null;
    const attempt = () => {
      if (!hasMoreRef.current) return;
      const isContentShort = scrollRoot.scrollHeight <= scrollRoot.clientHeight;
      if (!isContentShort) return;
      const remaining = cooldownRemainingMs(Date.now(), lastLoadAtRef.current);
      if (remaining === 0) {
        // cooldown 満了 → loadMore 発火 (setPage → visible.length 変化 → effect 再発火)
        loadMoreRef.current();
      } else {
        // cooldown 中 → 残り時間 + 余白後に再試行 (visible.length は変わらないので effect は
        // 再発火しない。この deferred retry が cascade を継続させる)
        retryId = setTimeout(attempt, remaining + 16);
      }
    };
    const id = setTimeout(attempt, 0);
    return () => {
      clearTimeout(id);
      if (retryId !== null) clearTimeout(retryId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadMoreRef / hasMoreRef は安定参照、lastLoadAtRef は useRef 安定参照
  }, [visible.length, hasMore, filtered.length, sentinelEl]);

  return { visible, hasMore, sentinelRef, notifyArticlesAdded, loadMore } as const;
}

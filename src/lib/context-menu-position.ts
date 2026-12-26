import type { CSSProperties } from "react";

/**
 * Context menu / popup の viewport-aware ポジショニング純粋関数。
 *
 * ArticleContextMenu / GalleryContextMenu / FeedItemComponent の 3 箇所で重複していた
 * inline IIFE を集約 (refactor agent 監査 #cycle で発見、信頼度 85%)。
 *
 * - 右端マージン 4px を確保するため `left = min(x, viewport.w - minWidth - 4)` でクランプ
 * - 左端マージン 4px を確保するため `left = max(4, left)` で下限ガード
 * - 下に収まる場合は top アンカー、上に収まる場合は bottom アンカー。
 *   どちらも不足する場合は広い側を選び、実際の余白を maxHeight として縦スクロールを許可する。
 *
 * viewport 寸法は引数で受けるか、未指定なら `window.innerWidth` / `window.innerHeight` から取得。
 *
 * FeedItemComponent のボタン起点は右寄せと上下の隙間を維持し、縦方向のみ同じ helper を使う。
 */
export function computeContextMenuPosition(
  x: number,
  y: number,
  minWidth: number,
  estimatedHeight: number,
  viewportWidth: number = typeof window !== "undefined" ? window.innerWidth : 0,
  viewportHeight: number = typeof window !== "undefined" ? window.innerHeight : 0,
): CSSProperties {
  const left = Math.min(x, viewportWidth - minWidth - 4);
  return {
    ...computeMenuVerticalPosition(y, y, estimatedHeight, viewportHeight),
    left: Math.max(4, left),
  };
}

/** 上下いずれにも収まらないメニューも、画面内で全項目をスクロールできるようにする。 */
export function computeMenuVerticalPosition(
  aboveAnchor: number,
  belowAnchor: number,
  estimatedHeight: number,
  viewportHeight: number,
): CSSProperties {
  const above = Math.max(0, Math.min(aboveAnchor, viewportHeight));
  const below = Math.max(0, Math.min(belowAnchor, viewportHeight));
  const spaceAbove = above;
  const spaceBelow = viewportHeight - below;
  if (spaceBelow >= estimatedHeight || (spaceAbove < estimatedHeight && spaceBelow >= spaceAbove)) {
    return { top: below, maxHeight: spaceBelow, overflowY: "auto" };
  }
  return { bottom: viewportHeight - above, maxHeight: spaceAbove, overflowY: "auto" };
}

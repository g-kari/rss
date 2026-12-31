"use client";

import { useId, useRef, useState, type ChangeEvent } from "react";
import { useToast } from "@/contexts/ToastContext";
import { useFullTextSearch } from "../../hooks/useFullTextSearch";
import { SAVED_SEARCH_STORAGE_ERROR } from "../../lib/saved-search-store";
import { downloadBlob } from "../../lib/download";
import { buildSavedSearchesJsonFile, parseSavedSearchesJson } from "../../lib/export-json";
import { apiFetch } from "../../lib/api-fetch";
import { describeOpmlImportResult } from "../../lib/opml-import-result";
import { devError } from "../../lib/dev-log";
import type { Article, Collection, OpmlImportResult } from "../../types";
import JsonRestoreControls from "./JsonRestoreControls";

import SingleFileSettings from "./SingleFileSettings";

interface ImportExportTabPanelProps {
  userId: string;
  hidden: boolean;
  articles: Article[];
  notes: Record<string, string>;
  setNote: (articleId: string, text: string) => void;
  bookmarkIds: Set<string>;
  readingListIds: Set<string>;
  toggleBookmark: (articleId: string) => void;
  toggleReadingList: (articleId: string) => void;
  collections: Collection[];
  addArticlesToCollection: (collectionId: string, articleIds: readonly string[]) => Promise<void>;
}

export default function ImportExportTabPanel({
  userId,
  hidden,
  articles,
  notes,
  setNote,
  bookmarkIds,
  readingListIds,
  toggleBookmark,
  toggleReadingList,
  collections,
  addArticlesToCollection,
}: ImportExportTabPanelProps) {
  const toast = useToast();
  const { savedSearches, importSaved } = useFullTextSearch();
  const importRef = useRef<HTMLInputElement>(null);
  const opmlDescriptionId = useId();
  const savedSearchImportRef = useRef<HTMLInputElement>(null);
  const [opmlLoading, setOpmlLoading] = useState(false);
  const [savedSearchLoading, setSavedSearchLoading] = useState(false);

  const handleExport = async () => {
    if (opmlLoading) return;
    setOpmlLoading(true);
    try {
      const res = await apiFetch("/api/feeds/export");
      if (!res.ok) throw new Error("export failed");
      const blob = await res.blob();
      downloadBlob(blob, "feeds.opml");
      toast.success("エクスポート完了");
    } catch (err) {
      devError("[ImportExportTabPanel] handleExport failed", err);
      toast.error("エクスポートに失敗しました");
    } finally {
      setOpmlLoading(false);
    }
  };

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // reset so the same file can be selected again
    e.target.value = "";
    const MAX_OPML_FILE_SIZE = 5 * 1024 * 1024; // 5MB
    if (file.size > MAX_OPML_FILE_SIZE) {
      toast.error("OPMLファイルのサイズが大きすぎます（上限5MB）");
      return;
    }
    setOpmlLoading(true);
    try {
      const text = await file.text();
      const res = await apiFetch("/api/feeds/import", {
        method: "POST",
        headers: { "Content-Type": "text/xml" },
        body: text,
      });
      const data = (await res.json()) as OpmlImportResult & { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "インポートに失敗しました");
      } else {
        const message = describeOpmlImportResult(data);
        if (message.isError) toast.error(message.text);
        else toast.success(message.text);
      }
    } catch (err) {
      devError("[ImportExportTabPanel] handleImport failed", err);
      toast.error("インポートに失敗しました");
    } finally {
      setOpmlLoading(false);
    }
  };

  const handleSavedSearchesExport = () => {
    if (savedSearches.length === 0) return;
    try {
      const { content, filename } = buildSavedSearchesJsonFile(savedSearches);
      downloadBlob(new Blob([content], { type: "application/json; charset=utf-8" }), filename);
      toast.success("保存済み検索条件をバックアップしました");
    } catch (err) {
      devError("[ImportExportTabPanel] saved searches export failed", err);
      toast.error("保存済み検索条件のバックアップに失敗しました");
    }
  };

  const handleSavedSearchesImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    if (file.size > 1024 * 1024) {
      toast.error("検索条件 JSON のサイズが大きすぎます（上限1MB）");
      return;
    }
    setSavedSearchLoading(true);
    try {
      const entries = parseSavedSearchesJson(await file.text());
      if (entries.length === 0) {
        toast.error("有効な検索条件が見つかりません");
        return;
      }
      if (importSaved(entries) === false) {
        toast.error(SAVED_SEARCH_STORAGE_ERROR);
        return;
      }
      toast.success(`${entries.length}件の検索条件を取り込みました`);
    } catch (err) {
      devError("[ImportExportTabPanel] saved searches import failed", err);
      toast.error("検索条件のインポートに失敗しました");
    } finally {
      setSavedSearchLoading(false);
    }
  };

  return (
    <div
      id="panel-import-export"
      role="tabpanel"
      aria-labelledby="tab-import-export"
      hidden={hidden}
    >
      <div className="flex flex-col gap-5 px-5 py-4">
        <span className="text-meta font-medium tracking-[0.25em] uppercase text-text-muted">
          フィードのインポート / エクスポート
        </span>
        <div
          data-setting-id="opml"
          tabIndex={-1}
          aria-label="OPML 入出力"
          className="flex flex-wrap gap-2"
        >
          <p
            id={opmlDescriptionId}
            className="basis-full text-[12px] text-text-soft leading-relaxed"
          >
            OPML
            は購読とグループの移行用です。フォルダーの階層は保持されません。直近のフォルダー名が同じ購読は同じグループにまとまります。空のグループは出力されません。検索条件・記事状態・メモなどは別途
            JSON で保存してください。
          </p>
          {/* OPML エクスポート */}
          <button
            type="button"
            disabled={opmlLoading}
            aria-describedby={opmlDescriptionId}
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] rounded-lg border border-border-default text-text-default hover:bg-surface-hover transition-colors disabled:opacity-50"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            OPMLエクスポート
          </button>

          {/* OPML インポート */}
          <input
            ref={importRef}
            type="file"
            accept=".opml,.xml"
            className="hidden"
            onChange={handleImport}
          />
          <button
            type="button"
            disabled={opmlLoading}
            aria-describedby={opmlDescriptionId}
            onClick={() => importRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] rounded-lg border border-border-default text-text-default hover:bg-surface-hover transition-colors disabled:opacity-50"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            OPMLインポート
          </button>
        </div>

        <span className="text-meta font-medium tracking-[0.25em] uppercase text-text-muted">
          保存済み検索条件
        </span>
        <div data-setting-id="saved-searches" tabIndex={-1} className="flex flex-col gap-2">
          <p className="text-[12px] text-text-soft leading-relaxed">
            名前を付けて保存した検索条件を、バックアップや別端末で再登録するときの参照用 JSON
            ファイルに保存できます。
          </p>
          <button
            type="button"
            disabled={savedSearches.length === 0}
            onClick={handleSavedSearchesExport}
            className="self-start flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-[44px] lg:min-h-[24px] text-[12px] rounded-lg border border-border-default text-text-default hover:bg-surface-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            検索条件を JSON 保存 ({savedSearches.length}件)
          </button>
          <input
            ref={savedSearchImportRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleSavedSearchesImport}
          />
          <button
            type="button"
            disabled={savedSearchLoading}
            onClick={() => savedSearchImportRef.current?.click()}
            className="self-start flex items-center gap-1.5 px-3 py-1.5 max-md:min-h-[44px] lg:min-h-[24px] text-[12px] rounded-lg border border-border-default text-text-default hover:bg-surface-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            検索条件を JSON 取込
          </button>
        </div>

        <JsonRestoreControls
          key={`json-restore:${userId}`}
          userId={userId}
          hidden={hidden}
          articles={articles}
          notes={notes}
          setNote={setNote}
          bookmarkIds={bookmarkIds}
          readingListIds={readingListIds}
          toggleBookmark={toggleBookmark}
          toggleReadingList={toggleReadingList}
          collections={collections}
          addArticlesToCollection={addArticlesToCollection}
        />

        <SingleFileSettings key={userId} userId={userId} active={!hidden} />
      </div>
    </div>
  );
}

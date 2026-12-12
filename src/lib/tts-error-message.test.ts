import { describe, expect, it } from "vitest";
import { formatTtsErrorMessage } from "./tts-adapter";

describe("読み上げに失敗したときの案内", () => {
  it("Piperのネットワーク失敗は再試行とボイス設定を案内する", () => {
    const message = formatTtsErrorMessage("network", "piper");
    expect(message).toContain("もう一度試す");
    expect(message).toContain("設定の「表示」→「読み上げ音声」で別のボイス");
  });

  it("Piperのモデル読込エラーはボイス設定を案内する", () => {
    expect(formatTtsErrorMessage("model-error", "piper")).toContain("読み上げ音声");
  });

  it("ブラウザ標準のネットワークエラーは変更しない", () => {
    expect(formatTtsErrorMessage("network", "web-speech")).toBe(
      "ネットワークエラーで読み上げに失敗しました",
    );
  });

  it.each(["canceled", "interrupted", "audio-busy"] as const)(
    "意図的な停止 %s はエラーとして案内しない",
    (reason) => {
      expect(formatTtsErrorMessage(reason, "piper")).toBeNull();
    },
  );
});

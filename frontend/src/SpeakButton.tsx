import { useState } from "react";
import { cleanForSpeech } from "./speechText";
import { useSpeechPlayer, type SpeechState } from "./useSpeechPlayer";

/**
 * 朗读按钮：喇叭图标，播放中变为动态音波。
 * 点击朗读传入的 Markdown 文本（自动清洗）；再次点击停止；
 * 点其他句子的朗读按钮会自动打断当前播放。
 */
export default function SpeakButton({ markdown }: { markdown: string }) {
  const [state, setState] = useState<SpeechState>("idle");
  const { speak, stop } = useSpeechPlayer();

  async function onClick() {
    if (state === "loading" || state === "playing") {
      stop();
      return;
    }
    try {
      await speak(cleanForSpeech(markdown), setState);
    } catch (e) {
      // 错误已在 state 回退 idle；这里只提示
      console.warn("TTS 播放失败:", e);
    }
  }

  const title =
    state === "loading"
      ? "正在合成语音…"
      : state === "playing"
        ? "点击停止"
        : "朗读这段讲解";

  return (
    <button
      type="button"
      className={`speak-btn ${state}`}
      onClick={() => void onClick()}
      title={title}
      aria-label={title}
      disabled={state === "loading"}
    >
      {state === "playing" ? (
        // 动态音波：4 根跳动的小竖线
        <span className="sound-wave" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
      ) : (
        // 喇叭图标（16px 线性，Notion 风格）
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M2.5 6.2v3.6h2.3L8.5 12V4L4.8 6.2H2.5z"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {state !== "loading" && (
            <path
              d="M10.8 5.5a3.2 3.2 0 010 5M12.4 4a5.2 5.2 0 010 8"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          )}
        </svg>
      )}
      {state === "loading" && <span className="speak-loading-dot" aria-hidden="true" />}
    </button>
  );
}

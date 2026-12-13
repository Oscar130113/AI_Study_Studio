import { useEffect, useRef } from "react";

/**
 * 全局 TTS 播放器（React hook）：整个应用共用一个 audio 实例。
 *
 * - speak(text)：清洗后的纯文本 → POST /api/tts → 播放；
 * - 再次调用 speak 自动打断上一句（abort 请求 + 停止当前播放）；
 * - stop()：手动停止；
 * - 状态机：idle / loading（合成中）/ playing（播放中）。
 */
export type SpeechState = "idle" | "loading" | "playing";

export function useSpeechPlayer() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);
  const stateRef = useRef<(s: SpeechState) => void>(() => {});

  // 延迟创建 audio（浏览器要求用户手势后才能播放，惰性即可）
  function ensureAudio(): HTMLAudioElement {
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }
    return audioRef.current;
  }

  function setState(s: SpeechState) {
    stateRef.current(s);
  }

  function cleanup() {
    abortRef.current?.abort();
    abortRef.current = null;
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
  }

  async function speak(
    text: string,
    onStateChange?: (s: SpeechState) => void,
  ): Promise<void> {
    // 读取用户设置的语速（设置页可调 0.5-2.0）
    let rate = 1.0;
    try {
      const res = await fetch("/api/settings");
      if (res.ok) {
        const d = await res.json();
        rate = Number(d.settings?.tts_rate) || 1.0;
      }
    } catch {
      /* 设置读取失败按默认语速 */
    }
    if (onStateChange) stateRef.current = onStateChange;

    // 打断上一句：中止请求 + 停止播放
    cleanup();

    const clean = text.trim();
    if (!clean) return;

    setState("loading");
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean }),
        signal: controller.signal,
      });
      if (!res.ok) {
        let detail = `语音合成失败（${res.status}）`;
        try {
          const body = await res.json();
          if (body?.detail) detail = body.detail;
        } catch {
          /* 非 JSON 响应 */
        }
        throw new Error(detail);
      }

      const blob = await res.blob();
      if (controller.signal.aborted) return; // 已被新播放打断

      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      const audio = ensureAudio();
      audio.src = url;

      audio.onended = () => setState("idle");
      audio.onerror = () => setState("idle");

      audio.playbackRate = rate;
      await audio.play();
      if (controller.signal.aborted) {
        // play 等待期间被新调用打断
        cleanup();
        return;
      }
      setState("playing");
    } catch (e) {
      if ((e as Error).name === "AbortError") return; // 被新播放打断，静默
      setState("idle");
      throw e;
    }
  }

  function stop() {
    cleanup();
    setState("idle");
  }

  // 组件卸载时清理
  useEffect(() => {
    return () => {
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { speak, stop };
}

/**
 * 回答模式（自学/辅导）全局状态：
 * - 初始值：localStorage 缓存 → 后端设置兜底；
 * - 切换即时写 localStorage + PATCH 后端设置（与设置页共用同一份数据）；
 * - 跨组件同步靠 storage 事件（同页多实例用自定义事件）。
 */
import { useCallback, useEffect, useState } from "react";
import type { StudyMode } from "./api";

const LS_KEY = "study_mode";
const EVT = "study-mode-changed";

function readCached(): StudyMode {
  try {
    const v = localStorage.getItem(LS_KEY);
    return v === "tutor" ? "tutor" : "self";
  } catch {
    return "self";
  }
}

export function useStudyMode() {
  const [mode, setMode] = useState<StudyMode>(readCached);

  // 跨标签页同步
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LS_KEY) setMode(e.newValue === "tutor" ? "tutor" : "self");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // 首屏从后端设置同步（localStorage 无值时）
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await fetch("/api/settings");
        const d = await r.json();
        const backendMode = d?.settings?.study_mode;
        if (alive && backendMode && !localStorage.getItem(LS_KEY)) {
          setMode(backendMode === "tutor" ? "tutor" : "self");
        }
      } catch {
        /* 离线时保持本地缓存 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const change = useCallback(async (next: StudyMode) => {
    setMode(next);
    try {
      localStorage.setItem(LS_KEY, next);
      window.dispatchEvent(new CustomEvent(EVT, { detail: next }));
    } catch {
      /* 存储满忽略 */
    }
    // 同步后端设置（与设置页一致；失败不阻塞交互）
    try {
      await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ study_mode: next }),
      });
    } catch {
      /* 离线时仅本地生效 */
    }
  }, []);

  return { mode, change };
}

/** 同页多实例监听（TutorDoc 与 设置页同时打开等场景）。 */
export function useStudyModeSync(onChange: (m: StudyMode) => void) {
  useEffect(() => {
    const h = (e: Event) => onChange((e as CustomEvent).detail === "tutor" ? "tutor" : "self");
    window.addEventListener(EVT, h);
    return () => window.removeEventListener(EVT, h);
  }, [onChange]);
}

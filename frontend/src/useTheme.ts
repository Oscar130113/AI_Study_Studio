import { useEffect } from "react";

/** 主题应用：根元素 data-theme + 背景同步（body 直用 --theme-bg）。 */
function applyTheme(theme: string) {
  const root = document.documentElement;
  if (theme === "notion" || !theme) root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

/**
 * 全局主题效果：挂载时读 localStorage（先本地即时生效），
 * 再拉 /api/settings 校准（多端一致）；监听 storage 事件同步其它标签页。
 */
export function useTheme() {
  useEffect(() => {
    // 1. 本地缓存立即应用（无闪烁）
    const cached = localStorage.getItem("ui_theme");
    if (cached) applyTheme(cached);

    // 2. 服务端校准
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const theme = d?.settings?.ui_theme;
        if (theme && theme !== cached) {
          localStorage.setItem("ui_theme", theme);
          applyTheme(theme);
        }
      })
      .catch(() => undefined);

    // 3. 设置页切换后广播（同页与跨页）
    const onStorage = (e: StorageEvent) => {
      if (e.key === "ui_theme") applyTheme(e.newValue ?? "notion");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
}

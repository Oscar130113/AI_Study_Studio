/** 教材列表全局状态：路由化后各页面共享（替代 App 内单一 state）。 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { listMaterials, uploadMaterial } from "./api";
import { useTheme } from "./useTheme";
import type { Material } from "./types";

interface MaterialsCtx {
  materials: Material[];
  loading: boolean;
  uploading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  upload: (files: FileList | null) => Promise<Material | null>;
  setError: (e: string | null) => void;
}

const Ctx = createContext<MaterialsCtx | null>(null);

export function MaterialsProvider({ children }: { children: ReactNode }) {
  useTheme();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      setMaterials(await listMaterials());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 轮询：存在解析中的教材时每 2s 刷新
  useEffect(() => {
    const pending = materials.some((m) => m.parse_status === "processing" || m.parse_status === "pending");
    if (!pending) return;
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [materials, refresh]);

  const upload = useCallback(
    async (files: FileList | null): Promise<Material | null> => {
      if (!files || files.length === 0) return null;
      setUploading(true);
      setError(null);
      let last: Material | null = null;
      try {
        for (const file of Array.from(files)) {
          const m = await uploadMaterial(file);
          last = m;
        }
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setUploading(false);
      }
      return last;
    },
    [refresh],
  );

  const value = useMemo(
    () => ({ materials, loading, uploading, error, refresh, upload, setError }),
    [materials, loading, uploading, error, refresh, upload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMaterials(): MaterialsCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useMaterials 必须在 MaterialsProvider 内使用");
  return v;
}

/** 教材展示名：优先 display_name，回落文件名。 */
export function dispName(m: { display_name?: string; original_name: string }): string {
  return (m.display_name || "").trim() || m.original_name;
}

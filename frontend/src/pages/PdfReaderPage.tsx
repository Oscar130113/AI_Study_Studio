/** 教材伴读页（路由 /material/:id/pdf）。 */
import { useNavigate, useSearchParams } from "react-router-dom";
import { Suspense, lazy } from "react";
import PdfErrorBoundary from "../PdfErrorBoundary";
import { dispName } from "../MaterialsContext";
import type { Material } from "../types";

const PdfReader = lazy(() => import("../PdfReader"));

/** 在知识树里按标题查找节点（取 page / page_end，供整节备课用）。 */
function findNode(material: Material, title: string): { title: string; page?: number; page_end?: number } | null {
  if (!title || !material.knowledge_tree) return null;
  let hit: { title: string; page?: number; page_end?: number } | null = null;
  const walk = (n: { title?: string; page?: number; page_end?: number; children?: unknown[] }) => {
    if (hit) return;
    if ((n.title ?? "").trim() === title.trim()) {
      hit = { title: n.title ?? "", page: n.page, page_end: n.page_end };
      return;
    }
    for (const c of (n.children as typeof n[] | undefined) ?? []) walk(c);
  };
  walk(material.knowledge_tree as never);
  return hit;
}

export default function PdfReaderPage({ material }: { material: Material }) {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const page = Number(sp.get("page")) || undefined;
  // 标题：优先 query 的章节/知识点名；空或"未命名"回落教材名（禁止出现"未命名节点"）
  const rawTitle = sp.get("title") ?? "";
  const nodeTitle = !rawTitle || rawTitle.includes("未命名") ? `教材伴读` : rawTitle;
  // 从知识树补齐页码范围：整节备课需要 page_start..page_end
  const treeNode = findNode(material, rawTitle);
  const nodePage = page ?? treeNode?.page;
  const nodePageEnd = treeNode?.page_end;

  return (
    <PdfErrorBoundary onExit={() => navigate(`/material/${material.id}`)}>
      <Suspense fallback={<div className="pdf-loading">PDF 加载中…</div>}>
        <PdfReader
          materialId={material.id}
          materialName={dispName(material)}
          node={{
            title: nodeTitle,
            page: nodePage,
            page_end: nodePageEnd,
          }}
          onClose={() => navigate(`/material/${material.id}`)}
        />
      </Suspense>
    </PdfErrorBoundary>
  );
}

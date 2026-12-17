/** 教材伴读页（路由 /material/:id/pdf）。 */
import { useNavigate, useSearchParams } from "react-router-dom";
import { Suspense, lazy } from "react";
import PdfErrorBoundary from "../PdfErrorBoundary";
import { dispName } from "../MaterialsContext";
import type { Material } from "../types";

const PdfReader = lazy(() => import("../PdfReader"));

export default function PdfReaderPage({ material }: { material: Material }) {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const page = Number(sp.get("page")) || undefined;
  // 标题：优先 query 的章节/知识点名；空或"未命名"回落教材名（禁止出现"未命名节点"）
  const rawTitle = sp.get("title") ?? "";
  const nodeTitle = !rawTitle || rawTitle.includes("未命名") ? `教材伴读` : rawTitle;

  return (
    <PdfErrorBoundary onExit={() => navigate(`/material/${material.id}`)}>
      <Suspense fallback={<div className="pdf-loading">PDF 加载中…</div>}>
        <PdfReader
          materialId={material.id}
          materialName={dispName(material)}
          node={{ title: page ? `${nodeTitle}（第 ${page} 页）` : `${nodeTitle}`, page }}
          onClose={() => navigate(`/material/${material.id}`)}
        />
      </Suspense>
    </PdfErrorBoundary>
  );
}

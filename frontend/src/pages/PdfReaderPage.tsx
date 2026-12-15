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

  return (
    <PdfErrorBoundary onExit={() => navigate(`/material/${material.id}`)}>
      <Suspense fallback={<div className="pdf-loading">PDF 加载中…</div>}>
        <PdfReader
          materialId={material.id}
          materialName={dispName(material)}
          node={{ title: `${dispName(material)} · 教材伴读`, page }}
          onClose={() => navigate(`/material/${material.id}`)}
        />
      </Suspense>
    </PdfErrorBoundary>
  );
}

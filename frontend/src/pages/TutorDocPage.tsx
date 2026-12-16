/** 知识点讲解页（路由 /material/:id/chat?node=标题）。 */
import { useNavigate, useSearchParams } from "react-router-dom";
import TutorDoc from "../TutorDoc";
import { dispName } from "../MaterialsContext";
import type { Material } from "../types";

export default function TutorDocPage({ material }: { material: Material }) {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const nodeTitle = sp.get("node") ?? "";

  // 无 node 参数 → 回概览
  if (!nodeTitle) {
    navigate(`/material/${material.id}`, { replace: true });
    return null;
  }
  return (
    <TutorDoc
      materialId={material.id}
      nodeTitle={nodeTitle}
      materialName={dispName(material)}
      node={{ title: nodeTitle || "教材伴读", summary: sp.get("summary") ?? "", page: Number(sp.get("page")) || undefined }}
      onClose={() => {
        const chap = sp.get("chapter");
        if (chap) navigate(`/material/${material.id}/chapter/${encodeURIComponent(chap)}`);
        else navigate(`/material/${material.id}`);
      }}
    />
  );
}

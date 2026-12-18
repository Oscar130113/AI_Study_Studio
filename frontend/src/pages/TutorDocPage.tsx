/** 知识点讲解页（路由 /material/:id/chat?node=标题）。 */
import { useNavigate, useSearchParams } from "react-router-dom";
import TutorDoc from "../TutorDoc";
import { dispName } from "../MaterialsContext";
import type { Material } from "../types";

/** 在知识树里按标题查节点（补 page / page_end）。 */
function findTreeNode(
  material: Material,
  title: string,
): { page?: number; page_end?: number } | null {
  if (!title || !material.knowledge_tree) return null;
  let hit: { page?: number; page_end?: number } | null = null;
  const walk = (n: { title?: string; page?: number; page_end?: number; children?: unknown[] }) => {
    if (hit) return;
    if ((n.title ?? "").trim() === title.trim()) {
      hit = { page: n.page, page_end: n.page_end };
      return;
    }
    for (const c of (n.children as typeof n[] | undefined) ?? []) walk(c);
  };
  walk(material.knowledge_tree as never);
  return hit;
}

export default function TutorDocPage({ material }: { material: Material }) {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const nodeTitle = sp.get("node") ?? "";
  const treeNode = findTreeNode(material, nodeTitle);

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
      node={{
        title: nodeTitle || "教材伴读",
        summary: sp.get("summary") ?? "",
        page: Number(sp.get("page")) || treeNode?.page,
        page_end: treeNode?.page_end,
      }}
      onClose={() => {
        const chap = sp.get("chapter");
        if (chap) navigate(`/material/${material.id}/chapter/${encodeURIComponent(chap)}`);
        else navigate(`/material/${material.id}`);
      }}
    />
  );
}

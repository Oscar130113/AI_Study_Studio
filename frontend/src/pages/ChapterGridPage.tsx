/** 章卡片网格页（路由 /material/:id/chapter/:chapTitle）。 */
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { SharedExpand, TiltPanel } from "../motion/components";
import { useStaggerFlow } from "../motion/hooks";
import { dispName } from "../MaterialsContext";
import type { KnowledgeNode, Material } from "../types";

function ChapterGridInner({ materialId, sections, onNav }: {
  materialId: number;
  sections: KnowledgeNode[];
  onNav: ReturnType<typeof useNavigate>;
}) {
  const staggerRef = useStaggerFlow<HTMLDivElement>();
  const [expand, setExpand] = useState<{ rect: DOMRect; node: KnowledgeNode } | null>(null);

  const openNode = (e: React.MouseEvent, sec: KnowledgeNode) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setExpand({ rect, node: sec });
    // FLIP 播放完成后路由跳转（280ms，与 SharedExpand 动画同步）
    window.setTimeout(
      () => onNav(`/material/${materialId}/chat?node=${encodeURIComponent(sec.title)}`),
      240,
    );
  };

  return (
    <>
      <div className="chapter-grid" ref={staggerRef}>
        {sections.map((sec) => (
          <TiltPanel key={sec.title} maxDeg={5} className="section-card-tilt">
            <button
              data-stagger
              className="section-card"
              onClick={(e) => openNode(e, sec)}
            >
              <span className="section-card-title">{sec.title}</span>
              {sec.summary && <span className="section-card-summary">{sec.summary}</span>}
            </button>
          </TiltPanel>
        ))}
      </div>
      <SharedExpand expanded={!!expand} originRect={expand?.rect ?? null} onClose={() => setExpand(null)}>
        {expand && (
          <div className="shared-expand-body">
            <h2 className="doc-title">{expand.node.title}</h2>
            {expand.node.summary && <p className="overview-sub">{expand.node.summary}</p>}
            <p className="overview-hint">正在进入 AI 讲解…</p>
          </div>
        )}
      </SharedExpand>
    </>
  );
}

export default function ChapterGridPage({ material }: { material: Material }) {
  const { chapTitle } = useParams();
  const navigate = useNavigate();
  if (!material.knowledge_tree) return <div className="canvas-empty">教材未解析</div>;
  const chapter = material.knowledge_tree.children?.find((c) => c.title === decodeURIComponent(chapTitle ?? ""));
  if (!chapter) return <div className="canvas-empty">章节不存在</div>;
  const sections: KnowledgeNode[] = chapter.children ?? [];

  return (
    <div className="chapter-grid-page">
      <header className="doc-head">
        <div className="doc-kicker">{dispName(material)}</div>
        <h1 className="doc-title">{chapter.title}</h1>
        <p className="overview-sub">{chapter.summary || `本章共 ${sections.length} 个小节/知识点`}</p>
        {sections.length > 0 && (
          <button className="btn ghost" onClick={() => navigate(`/material/${material.id}/chat?node=${encodeURIComponent(chapter.title)}&chapter=${encodeURIComponent(chapter.title)}`)}>
            讲解本章
          </button>
        )}
      </header>
      {sections.length === 0 ? (
        <p className="overview-hint">本章暂无下级内容，可点「讲解本章」直接学习。</p>
      ) : (
        <ChapterGridInner materialId={material.id} sections={sections} onNav={navigate} />
      )}
    </div>
  );
}

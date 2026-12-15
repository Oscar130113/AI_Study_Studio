import { Highlighter } from "lucide-react";

/**
 * 教材伴读 · 宣传 feature card（Stageshow 构图规则：720×340 hero、
 * 3-7 个真实字符串、其余 Bar 填充、左栏讲解右栏教材硬裁切、卫星卡跨边）。
 * 纯展示组件，不参与运行时逻辑——真实荧光笔仍基于 react-pdf 文本层坐标。
 */
export function CompanionCard() {
  return (
    <div className="stage-hero">
      <div className="stage-window">
        {/* 左：AI 讲解面板 */}
        <div className="stage-side">
          <div className="stage-side-head">
            <span className="stage-dot" />
            <span className="stage-title">AI 讲解</span>
            <span className="stage-status">讲解中 · 第 2/6 段</span>
          </div>
          <div className="stage-seg active">
            <p className="stage-seg-text">先化简，再求值：把括号展开、合并同类项，再代入 x=2。</p>
            <span className="stage-chip">「先化简，再求值」</span>
          </div>
          <div className="stage-seg">
            <p className="stage-seg-text bar-row" />
            <p className="stage-seg-text bar-row short" />
          </div>
          <div className="stage-seg">
            <p className="stage-seg-text bar-row" />
          </div>
          <div className="stage-caption">
            <span className="stage-tag">AI 讲解</span>
            <span>这一页主要练习整式的化简求值…</span>
          </div>
        </div>
        {/* 右：教材单页（荧光句 + Bar 填充） */}
        <div className="stage-page">
          <div className="stage-line title" />
          <div className="stage-sentence hl">7. 先化简，再求值：(1) x(1−x²)+x²(x−1)+x(x+1)，其中 x=2；</div>
          <div className="stage-line" />
          <div className="stage-line w80" />
          <div className="stage-line w60" />
          <div className="stage-figure" />
          <div className="stage-line" />
          <div className="stage-line w70" />
        </div>
        {/* 卫星卡：跨窗边的荧光笔提示 */}
        <div className="stage-satellite">
          <Highlighter size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>整句荧光 · 随讲解扫过</span>
        </div>
      </div>
    </div>
  );
}

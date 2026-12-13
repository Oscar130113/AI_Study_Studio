import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { TreeChart } from "echarts/charts";
import { TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { depthColor, toMapNodes } from "./knowledgeMapData";
import type { KnowledgeNode } from "./types";

echarts.use([TreeChart, TooltipComponent, CanvasRenderer]);

/**
 * 知识导图：横向树布局（左→右），滚轮缩放、拖拽平移。
 * - 点击节点：触发 AI 讲解，并把该节点高亮居中；
 * - 节点折叠/展开为 ECharts 内置行为。
 */
export default function KnowledgeMap({
  root,
  onSelectNode,
}: {
  root: KnowledgeNode;
  onSelectNode: (node: KnowledgeNode) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  // 用 ref 保存最新回调，避免 chart 实例因回调变化被反复重建
  const selectRef = useRef(onSelectNode);
  selectRef.current = onSelectNode;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = echarts.init(container);
    chartRef.current = chart;

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    chart.setOption({
      tooltip: {
        trigger: "item",
        triggerOn: "mousemove",
        formatter: (params: { data?: { name?: string; childCount?: number; depth?: number } }) => {
          const d = params.data ?? {};
          const count = d.childCount ?? 0;
          const kind = d.depth === 0 ? "教材" : count > 0 ? `章节（${count} 个子节点）` : "知识点";
          // 标签截断到 8 字，tooltip 显示完整标题
          const name = d.name ?? "";
          const fullName = name.length > 9 ? `${name.slice(0, 9)}…（${name.length} 字）` : name;
          return `${fullName}<br/><span style="color:#a8a29e">${kind} · 点击讲解</span>`;
        },
      },
      series: [
        {
          type: "tree",
          data: [toMapNodes(root)],
          roam: true, // 滚轮缩放 + 拖拽平移
          layout: "orthogonal",
          orient: "LR", // 横向：根在左，叶子向右展开
          symbol: "circle",
          symbolSize: (_value: unknown, params: { data?: { depth?: number } }) =>
            [16, 12, 10, 8][Math.min(params.data?.depth ?? 3, 3)],
          edgeShape: "polyline",
          initialTreeDepth: 1, // 初始只展开第一层（知识体系 → 章），章默认折叠
          // 横向布局的边距：上下留白给多层级，左右给长标签；
          // 层级间距由 label 宽度 + 边距间接撑开（tree 无 nodeGap/layerPadding）
          top: "4%",
          left: "4%",
          bottom: "4%",
          right: "10%",
          lineStyle: {
            color: "#e9e7e4",
            width: 1.5,
          },
          label: {
            position: "right",
            distance: 8,
            fontSize: 12,
            lineHeight: 16,
            color: "#37352f",
            backgroundColor: "rgba(247,246,243,0.92)",
            padding: [3, 8],
            borderRadius: 4,
            borderColor: "#e9e7e4",
            borderWidth: 1,
            // 最多约 8 个中文字（8×12px=96px + padding），防横向撑长
            width: 96,
            overflow: "truncate",
          },
          leaves: {
            label: {
              position: "right",
              align: "left",
              width: 96,
            },
          },
          emphasis: {
            focus: "ancestor",
            itemStyle: {
              shadowBlur: 0, // Notion 风格：不用阴影跳变
              borderColor: "#37352f",
              borderWidth: 2,
            },
            label: {
              fontWeight: 600,
            },
          },
          expandAndCollapse: true,
          animationDuration: 200,
          animationDurationUpdate: 180,
          itemStyle: {
            color: (params: { data?: { depth?: number } }) =>
              depthColor(params.data?.depth ?? 0),
            borderColor: "#f7f6f3",
            borderWidth: 2,
          },
          // 每层独立样式：浅层信息更重要，标签更宽
          levels: [
            { depth: 0, label: { width: 110, fontWeight: 600, fontSize: 13 } },
            { depth: 1, label: { width: 100 } },
            { depth: 2, label: { width: 96 } },
            { depth: 3, label: { width: 96 } },
          ],
          // 展开时标签重叠则自动隐藏后者（防上下挤压重叠）
          labelLayout: { hideOverlap: true },
        },
      ],
    });

    const onClick = (params: { componentType?: string; data?: unknown }) => {
      if (params.componentType !== "series") return;
      const data = params.data as { name?: string } | null | undefined;
      if (!data?.name) return;
      // ECharts 只给回 name；在树里按标题找回原节点（含 children/summary）
      const found = findByTitle(root, data.name);
      if (found) {
        selectRef.current(found);
        // 视觉聚焦：祖先链高亮（emphasis.focus=ancestor 已配置），
        // 再叠加选中态描边，等效"高亮居中"的焦点效果
        highlightNode(chart, data.name);
      }
    };
    chart.on("click", onClick);

    return () => {
      chart.off("click", onClick);
    };
  }, [root]);

  return (
    <div className="knowledge-map">
      <div className="map-hint">
        左→右展开 · 滚轮缩放 · 拖拽平移 · 点击节点折叠/讲解并聚焦
      </div>
      <div ref={containerRef} className="map-canvas" />
    </div>
  );
}

/** 高亮指定节点：先清除全部选中态，再对新节点做选中描边。 */
function highlightNode(chart: echarts.ECharts, title: string) {
  try {
    chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
    chart.dispatchAction({
      type: "highlight",
      seriesIndex: 0,
      name: title,
    });
  } catch {
    // 高亮失败不影响讲解触发
  }
}

/** 按标题在树中查找节点（深度优先，返回第一个匹配）。 */
function findByTitle(root: KnowledgeNode, title: string): KnowledgeNode | null {
  if (root.title === title) return root;
  for (const child of root.children ?? []) {
    const found = findByTitle(child, title);
    if (found) return found;
  }
  return null;
}

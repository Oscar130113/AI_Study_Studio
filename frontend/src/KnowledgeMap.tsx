import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { TreeChart } from "echarts/charts";
import { TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { depthColor, toMapNodes } from "./knowledgeMapData";
import type { KnowledgeNode } from "./types";

echarts.use([TreeChart, TooltipComponent, CanvasRenderer]);

/**
 * 知识导图：把 JSON 知识树渲染成可缩放、拖拽的树状节点网络图。
 * 点击节点触发 AI 讲解（onSelectNode）；拖拽背景平移、滚轮缩放由
 * ECharts 的 roam 提供，节点折叠展开为 ECharts 内置行为。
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
          return `${d.name ?? ""}<br/><span style="color:#9ca3af">${kind} · 点击讲解</span>`;
        },
      },
      series: [
        {
          type: "tree",
          data: [toMapNodes(root)],
          roam: true, // 滚轮缩放 + 拖拽平移
          layout: "orthogonal", // 自顶向下的树形布局
          orient: "TB",
          symbol: "circle",
          symbolSize: (_value: unknown, params: { data?: { depth?: number } }) =>
            [14, 11, 9, 7][Math.min(params.data?.depth ?? 3, 3)],
          edgeShape: "polyline",
          initialTreeDepth: 2, // 与树形视图一致：默认展开前两层
          top: "4%",
          left: "6%",
          bottom: "4%",
          right: "6%",
          lineStyle: {
            color: "#cbd5e1",
            width: 1.5,
          },
          label: {
            position: "bottom",
            distance: 6,
            fontSize: 12,
            color: "#1f2430",
            backgroundColor: "rgba(255,255,255,0.9)",
            padding: [2, 6],
            borderRadius: 4,
            borderColor: "#e3e6ea",
            borderWidth: 1,
            width: 120,
            overflow: "truncate",
          },
          leaves: {
            label: {
              position: "bottom",
              align: "center",
            },
          },
          emphasis: {
            focus: "ancestor",
            itemStyle: {
              shadowBlur: 6,
              shadowColor: "rgba(37,99,235,0.4)",
            },
          },
          expandAndCollapse: true,
          animationDuration: 250,
          animationDurationUpdate: 200,
          itemStyle: {
            color: (params: { data?: { depth?: number } }) =>
              depthColor(params.data?.depth ?? 0),
          },
        },
      ],
    });

    const onClick = (params: { componentType?: string; data?: unknown }) => {
      if (params.componentType !== "series") return;
      const data = params.data as { name?: string } | null | undefined;
      if (!data?.name) return;
      // ECharts 只给回 name；在树里按标题找回原节点（含 children/summary）
      const found = findByTitle(root, data.name);
      if (found) selectRef.current(found);
    };
    chart.on("click", onClick);

    return () => {
      chart.off("click", onClick);
    };
  }, [root]);

  return (
    <div className="knowledge-map">
      <div className="map-hint">滚轮缩放 · 拖拽平移 · 点击节点折叠/展开 · 单击节点标题触发 AI 讲解</div>
      <div ref={containerRef} className="map-canvas" />
    </div>
  );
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

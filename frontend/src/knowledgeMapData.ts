import type { KnowledgeNode } from "./types";

/** ECharts tree 系列的节点结构（只需要我们用到的字段）。 */
export interface MapNode {
  name: string;
  /** 节点自定义数据：层级与子节点数，供样式/tooltip 使用。 */
  depth: number;
  childCount: number;
  children?: MapNode[];
}

/**
 * 每个节点最多渲染的子节点数（防一次性渲染数百节点卡死）。
 * 超出部分以"…还有 N 项"占位；树已降维到 3 层，通常不会触发。
 */
const MAX_CHILDREN_PER_NODE = 20;

/** 知识点树 → ECharts tree 数据。初始展开层数由 initialTreeDepth 控制。 */
export function toMapNodes(root: KnowledgeNode): MapNode {
  function walk(node: KnowledgeNode, depth: number): MapNode {
    const children = node.children ?? [];
    const shown = children.slice(0, MAX_CHILDREN_PER_NODE);
    const rest = children.length - shown.length;
    const mapChildren = shown.map((c) => walk(c, depth + 1));
    if (rest > 0) {
      mapChildren.push({
        name: `…还有 ${rest} 项`,
        depth: depth + 1,
        childCount: 0,
      });
    }
    return {
      name: node.title,
      depth,
      childCount: children.length,
      children: mapChildren.length > 0 ? mapChildren : undefined,
    };
  }
  return walk(root, 0);
}

/**
 * 按层级取颜色 —— Notion 风格的低饱和配色：
 * 根（墨色）、章（蓝）、节（青）、知识点（绿），与米色纸面和谐。
 */
export const DEPTH_COLORS = ["#37352f", "#2eaadc", "#0f9295", "#4dab9a"] as const;

export function depthColor(depth: number): string {
  return DEPTH_COLORS[Math.min(depth, DEPTH_COLORS.length - 1)];
}

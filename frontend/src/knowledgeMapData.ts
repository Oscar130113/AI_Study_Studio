import type { KnowledgeNode } from "./types";

/** ECharts tree 系列的节点结构（只需要我们用到的字段）。 */
export interface MapNode {
  name: string;
  /** 节点自定义数据：层级与子节点数，供样式/tooltip 使用。 */
  depth: number;
  childCount: number;
  children?: MapNode[];
}

/** 知识点树 → ECharts tree 数据。初始展开层数由 initialTreeDepth 控制。 */
export function toMapNodes(root: KnowledgeNode): MapNode {
  function walk(node: KnowledgeNode, depth: number): MapNode {
    const children = node.children ?? [];
    return {
      name: node.title,
      depth,
      childCount: children.length,
      children: children.map((c) => walk(c, depth + 1)),
    };
  }
  return walk(root, 0);
}

/** 按层级取颜色（根/章节/小节/知识点）。 */
export const DEPTH_COLORS = ["#2563eb", "#7c3aed", "#0891b2", "#059669"] as const;

export function depthColor(depth: number): string {
  return DEPTH_COLORS[Math.min(depth, DEPTH_COLORS.length - 1)];
}

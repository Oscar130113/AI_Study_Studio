import { useState } from "react";
import type { KnowledgeNode } from "./types";

/**
 * 树形组件：递归渲染知识点树。
 * - 每层可展开/收起；
 * - 点击节点标题（非展开箭头区域）触发 onSelect 回调，
 *   由父组件在主画布展示该知识点的 AI 讲解。
 * - compact：侧边栏内使用的紧凑排版（更小缩进与字号）。
 * - selectedTitle：当前正在阅读的节点标题，用于高亮。
 */
function TreeNode({
  node,
  depth,
  onSelect,
  compact,
  selectedTitle,
}: {
  node: KnowledgeNode;
  depth: number;
  onSelect: (node: KnowledgeNode) => void;
  compact?: boolean;
  selectedTitle?: string | null;
}) {
  // 侧边栏只默认展开第一层（depth 0），画布内展开前两层
  const [open, setOpen] = useState(compact ? depth < 1 : depth < 2);
  const hasChildren = !!node.children && node.children.length > 0;
  const selected = selectedTitle === node.title;
  const indent = compact ? depth * 12 + 4 : depth * 20 + 8;

  return (
    <li className="tree-node">
      <div
        className={`tree-row ${compact ? "compact" : ""} ${selected ? "selected" : ""}`}
        style={{ paddingLeft: `${indent}px` }}
      >
        <span className="tree-handle" aria-hidden="true" title="可移动">
          ⠿
        </span>
        <span
          className={`tree-toggle ${hasChildren ? "" : "leaf"} ${open ? "open" : ""}`}
          onClick={() => hasChildren && setOpen((o) => !o)}
        >
          {hasChildren ? "▸" : ""}
        </span>
        <span
          className="tree-title"
          onClick={() => onSelect(node)}
          title={node.title}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect(node);
            }
          }}
        >
          {node.title}
        </span>
        {hasChildren && <span className="tree-count">{node.children!.length}</span>}
      </div>
      {hasChildren && open && (
        <ul className="tree-children">
          {node.children!.map((child, i) => (
            <TreeNode
              key={i}
              node={child}
              depth={depth + 1}
              onSelect={onSelect}
              compact={compact}
              selectedTitle={selectedTitle}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function KnowledgeTree({
  root,
  onSelect,
  compact,
  selectedTitle,
}: {
  root: KnowledgeNode;
  onSelect: (node: KnowledgeNode) => void;
  compact?: boolean;
  selectedTitle?: string | null;
}) {
  return (
    <div className={`knowledge-tree ${compact ? "compact" : ""}`}>
      <ul className="tree-root">
        <TreeNode
          node={root}
          depth={0}
          onSelect={onSelect}
          compact={compact}
          selectedTitle={selectedTitle}
        />
      </ul>
    </div>
  );
}

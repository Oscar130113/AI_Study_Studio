import { useRef, useState } from "react";
import type { KnowledgeNode, Material } from "./types";
import { STATUS_LABEL } from "./status";
import KnowledgeTree from "./KnowledgeTree";

/** 侧边栏导航视图：study = 学习画布；wrongbook/plan 为功能页。 */
export type NavPage = "study" | "wrongbook" | "plan";

/**
 * 固定侧边栏（可折叠）：Logo / 上传 / 功能入口 / 教材列表（就地展开知识树）/ 用户信息。
 * 折叠后只保留一条窄边，主画布占满。
 */
export default function Sidebar({
  materials,
  navPage,
  activeMaterialId,
  activeNodeTitle,
  uploading,
  collapsed,
  onToggleCollapse,
  onUpload,
  onSelectMaterial,
  onSelectNode,
  onNav,
}: {
  materials: Material[];
  navPage: NavPage;
  activeMaterialId: number | null;
  activeNodeTitle: string | null;
  uploading: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onUpload: (files: FileList | null) => void;
  onSelectMaterial: (id: number) => void;
  onSelectNode: (material: Material, node: KnowledgeNode) => void;
  onNav: (page: NavPage) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // 侧边栏内就地展开的教材（默认展开当前选中教材）
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const openId = expandedId ?? activeMaterialId;

  if (collapsed) {
    return (
      <aside className="sidebar collapsed">
        <button
          className="btn ghost sidebar-collapse"
          onClick={onToggleCollapse}
          title="展开侧边栏"
          aria-label="展开侧边栏"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <span className="logo-mark">学</span>
        <span className="logo-name">AI 学习系统</span>
        <button
          className="btn ghost sidebar-collapse"
          onClick={onToggleCollapse}
          title="折叠侧边栏"
          aria-label="折叠侧边栏"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      <button
        className="btn new-material-btn"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
        {uploading ? "上传中…" : "新建 / 上传教材"}
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="file-input"
        onChange={(e) => {
          onUpload(e.target.files);
          e.target.value = "";
        }}
      />

      <nav className="sidebar-nav">
        <button
          className={`side-link ${navPage === "wrongbook" ? "active" : ""}`}
          onClick={() => onNav("wrongbook")}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3.5 4.5h9M3.5 8h9M3.5 11.5h5.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          错题本
        </button>
        <button
          className={`side-link ${navPage === "plan" ? "active" : ""}`}
          onClick={() => onNav("plan")}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          学习计划
        </button>
      </nav>

      <div className="sidebar-section-label">教材（{materials.length}）</div>
      <div className="sidebar-materials">
        {materials.length === 0 ? (
          <p className="sidebar-empty">
            还没有教材
            <br />
            点上方按钮上传第一份
          </p>
        ) : (
          materials.map((m) => {
            const open = openId === m.id;
            const hasTree =
              m.parse_status === "done" && !!m.knowledge_tree;
            return (
              <div key={m.id} className="side-material-group">
                <button
                  className={`side-material ${navPage === "study" && activeMaterialId === m.id ? "active" : ""}`}
                  onClick={() => {
                    setExpandedId(open ? null : m.id);
                    onSelectMaterial(m.id);
                  }}
                  title={m.original_name}
                >
                  <span className={`side-caret ${open ? "open" : ""}`}>
                    {hasTree ? "▸" : ""}
                  </span>
                  <span className="side-material-name">{m.original_name}</span>
                  <span
                    className={`side-dot ${m.parse_status}`}
                    title={STATUS_LABEL[m.parse_status]}
                  />
                </button>

                {open && hasTree && m.knowledge_tree && (
                  <div className="side-tree">
                    <KnowledgeTree
                      root={m.knowledge_tree}
                      compact
                      selectedTitle={
                        activeMaterialId === m.id ? activeNodeTitle : null
                      }
                      onSelect={(node) => onSelectNode(m, node)}
                    />
                  </div>
                )}
                {open && !hasTree && (
                  <div className="side-tree-hint">{STATUS_LABEL[m.parse_status]}</div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-user">
        <span className="user-avatar">生</span>
        <div className="user-info">
          <span className="user-name">学生</span>
          <span className="user-desc">学习中</span>
        </div>
      </div>
    </aside>
  );
}

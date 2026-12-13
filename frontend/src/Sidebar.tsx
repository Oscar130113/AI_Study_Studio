import { useEffect, useRef, useState } from "react";
import type { KnowledgeNode, Material } from "./types";

/** 侧边栏导航视图：study = 学习画布；wrongbook/plan 为功能页。 */
export type NavPage = "study" | "wrongbook" | "plan" | "settings" | "home";

/** 全局搜索命中项。 */
export interface SearchHit {
  title: string;
  summary: string;
  path: string[];
  material_id?: number;
  material_name?: string;
}

/**
 * 固定侧边栏（可折叠）：Logo / 搜索框 / 上传 / 功能入口 / 章级目录 / 用户信息。
 * 侧边栏只做"目录"：展示章级别（树的第一层），点击章在主画布展开节卡片。
 * 全局搜索实时下拉，点击直达 AI 讲解文档。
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
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 防抖搜索：300ms 后请求 /api/search
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const q = query.trim();
    if (q.length < 2) {
      setHits(null);
      return;
    }
    searchTimer.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        setHits(res.ok ? await res.json() : []);
      } catch {
        setHits([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [query]);

  // 当前选中教材的章级目录（树的第一层）
  const activeMaterial = materials.find((m) => m.id === activeMaterialId) ?? null;
  const chapters: KnowledgeNode[] =
    activeMaterial?.knowledge_tree?.children ?? [];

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

  function pickHit(hit: SearchHit) {
    // 命中项 → 找到对应 Material 与节点对象，跳转到讲解文档
    const material = materials.find((m) =>
      hit.material_id != null ? m.id === hit.material_id : m.id === activeMaterialId,
    );
    if (!material?.knowledge_tree) return;
    const node = findNodeByPath(material.knowledge_tree, hit.title);
    if (node) {
      onSelectMaterial(material.id);
      onSelectNode(material, node);
    }
    setQuery("");
    setHits(null);
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <button
          className="btn ghost sidebar-home-btn"
          onClick={() => onNav("home")}
          title="回主页（新建对话）"
          aria-label="回主页"
        >
          <span className="logo-mark">学</span>
        </button>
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

      {/* 全局搜索 */}
      <div className="sidebar-search">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="search-icon">
          <circle cx="7" cy="7" r="4.2" stroke="currentColor" strokeWidth="1.2" />
          <path d="M10.2 10.2L13.5 13.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
        <input
          type="text"
          className="search-input"
          placeholder="搜索知识点…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuery("");
              setHits(null);
            }
          }}
        />
        {query && (
          <button className="search-clear" onClick={() => { setQuery(""); setHits(null); }} aria-label="清空">
            ×
          </button>
        )}
        {hits !== null && (
          <div className="search-dropdown">
            {searching ? (
              <div className="search-empty">搜索中…</div>
            ) : hits.length === 0 ? (
              <div className="search-empty">没有匹配的知识点</div>
            ) : (
              hits.map((hit, i) => (
                <button key={i} className="search-hit" onClick={() => pickHit(hit)}>
                  <span className="search-hit-title">{hit.title}</span>
                  <span className="search-hit-path">
                    {hit.material_name ?? ""} · {(hit.path ?? []).slice(0, 2).join(" / ")}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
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

      <div className="sidebar-section-label">
        {activeMaterial ? `${activeMaterial.original_name} · 目录` : "教材目录"}
      </div>
      <div className="sidebar-materials">
        {!activeMaterial ? (
          <p className="sidebar-empty">
            还没有教材
            <br />
            点上方按钮上传第一份
          </p>
        ) : (
          chapters.map((ch) => (
            <button
              key={ch.title}
              className={`side-chapter ${activeNodeTitle === ch.title ? "active" : ""}`}
              onClick={() => onSelectNode(activeMaterial, ch)}
              title={ch.title}
            >
              <span className="side-chapter-name">{ch.title}</span>
              <span className="side-chapter-count">{ch.children?.length ?? 0}</span>
            </button>
          ))
        )}
      </div>

      <nav className="sidebar-nav sidebar-nav-bottom">
        <button
          className={`side-link ${navPage === "settings" ? "active" : ""}`}
          onClick={() => onNav("settings")}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.2" />
            <path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          设置
        </button>
      </nav>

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

/** 按标题在树中递归查找节点。 */
function findNodeByPath(root: KnowledgeNode, title: string): KnowledgeNode | null {
  if (root.title === title) return root;
  for (const child of root.children ?? []) {
    const found = findNodeByPath(child, title);
    if (found) return found;
  }
  return null;
}

import { forwardRef, useEffect, useRef, useState, type ForwardedRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMaterials } from "./MaterialsContext";
import type { KnowledgeNode, Material } from "./types";

/** 教材展示名：优先 display_name（AI 书名/用户重命名），回落文件名。 */
export function dispName(m: { display_name?: string; original_name: string }): string {
  return (m.display_name || "").trim() || m.original_name;
}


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
interface SidebarProps {
  /** 无 props：折叠态/导航全部内聚（路由化后 Sidebar 是持久布局，自管状态）。 */
}

function SidebarInner(
  {}: SidebarProps,
  ref: ForwardedRef<HTMLElement>,
) {
  const navigate = useNavigate();
  const location = useLocation();
  const { materials, uploading, upload, refresh } = useMaterials();
  // 折叠态内聚：Cmd/Ctrl+B 切换；首页（/ 或 /home）自动收起，其余路由展开
  const [collapsed, setCollapsed] = useState(false);
  // 左缘热区「预览展开」：不改 pinned 状态，只是临时铺开；点击任一入口才固定展开
  const [peeking, setPeeking] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setCollapsed((c) => !c);
        setPeeking(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const onHome = location.pathname === "/" || location.pathname === "/home";
  useEffect(() => {
    setCollapsed(onHome);
    if (onHome) setPeeking(false);
  }, [onHome]);
  const inputRef = useRef<HTMLInputElement>(null);

  // 视觉折叠态 = pinned 折叠 且 未处于热区预览
  const visuallyCollapsed = collapsed && !peeking;

  // 左缘 70px 热区：折叠态悬停 → 预览展开；移开（> 侧栏宽 + 6px）300ms 后收回（防抖不抖动）。
  // 展开按钮/⌘B 的手动展开是 pinned，不受移开影响。
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const peekRef = useRef(peeking);
  peekRef.current = peeking;
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const cancelTimer = () => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
    };
    const onMove = (e: MouseEvent) => {
      const x = e.clientX;
      if (collapsedRef.current && !peekRef.current) {
        // 折叠态：进入左缘 70px 热区 → 立即预览展开
        if (x <= 70) {
          cancelTimer();
          setPeeking(true);
        }
      } else if (peekRef.current) {
        // 预览态：鼠标离开侧栏（240px）+ 6px 缓冲 → 300ms 后收回
        if (x > 246) {
          if (!hoverTimerRef.current) {
            hoverTimerRef.current = setTimeout(() => {
              hoverTimerRef.current = null;
              setPeeking(false);
            }, 300);
          }
        } else {
          cancelTimer();
        }
      }
    };
    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      cancelTimer();
    };
  }, []);

  // 点击侧栏内任何导航入口 = 使用意图 → 固定展开（pinned）
  const pinExpanded = () => {
    setCollapsed(false);
    setPeeking(false);
  };

  // 派生：URL → 高亮状态
  const pathParts = location.pathname.split("/").filter(Boolean);
  const activeMaterialId = pathParts[0] === "material" ? Number(pathParts[1]) : null;
  const navPage: NavPage = location.pathname.startsWith("/wrongbook")
    ? "wrongbook"
    : location.pathname.startsWith("/plan")
      ? "plan"
      : location.pathname.startsWith("/settings")
        ? "settings"
        : "study";
  const activeMaterial = materials.find((m) => m.id === activeMaterialId) ?? null;
  const chapters = activeMaterial?.knowledge_tree?.children ?? [];

  // 重命名状态（本地）
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const onSelectMaterial = (id: number) => {
    pinExpanded();
    navigate(`/material/${id}`);
  };
  const onNav = (page: NavPage) => {
    pinExpanded();
    if (page === "home") navigate("/home");
    else navigate(`/${page}`);
  };
  const onUpload = (files: FileList | null) => {
    void upload(files).then((m) => {
      if (m) navigate(`/material/${m.id}`);
    });
  };
  const onRenameMaterial = async (id: number, name: string) => {
    setRenamingId(null);
    if (!name.trim()) return;
    const { renameMaterial } = await import("./api");
    try {
      await renameMaterial(id, name.trim());
      await refresh();
    } catch (e) {
      console.error("重命名失败", e);
    }
  };
  const onSelectNode = (material: Material, node: KnowledgeNode) => {
    // 章级 → 章网格；节/知识点 → 讲解
    pinExpanded();
    const isChapter = material.knowledge_tree?.children?.some((c) => c.title === node.title);
    // 带上 page：进入讲解后可一键跳到原书页码（无页码则不带，PdfReader 回落第 1 页）
    const pg = node.page ? `&page=${node.page}` : "";
    if (isChapter) {
      navigate(
        `/material/${material.id}/chapter/${encodeURIComponent(node.title)}${node.page ? `?page=${node.page}` : ""}`,
      );
    } else {
      navigate(`/material/${material.id}/chat?node=${encodeURIComponent(node.title)}${pg}`);
    }
  };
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

  // 注意：单一 DOM 树 + CSS 淡出（展开过渡期间窄容器不会逐字换行）。
  // activeMaterial/chapters 已在上面由 URL 派生。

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
    <aside className={`sidebar ${visuallyCollapsed ? "collapsed" : ""}`} ref={ref}>
      <div className="sidebar-logo">
        <button
          className="btn ghost sidebar-home-btn"
          onClick={() => {
            pinExpanded();
            onNav("home");
          }}
          title="回主页（新建对话）"
          aria-label="回主页"
        >
          <span className="logo-mark">学</span>
        </button>
        <span className="logo-name">AI 学习系统</span>
        <button
          className="btn ghost sidebar-collapse"
          onClick={() => {
            setPeeking(false);
            setCollapsed((c) => !c);
          }}
          title={collapsed ? "展开侧边栏 (⌘B)" : "折叠侧边栏 (⌘B)"}
          aria-label={collapsed ? "展开侧边栏" : "折叠侧边栏"}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            style={{ transform: collapsed ? "scaleX(-1)" : "none" }}
          >
            <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      {/* 最近对话（全局聊天 localStorage，最多 3 条；无历史时不渲染） */}
      <RecentChats onOpen={() => navigate("/chat")} />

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
        className="btn new-chat-btn"
        onClick={() => onNav("home")}
        title="新建对话"
      >
        {/* 展开态：加号+底线；折叠态：对话气泡（区分上传加号） */}
        <svg className="icon-expanded" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M5.5 12.5h5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.5" />
        </svg>
        <svg className="icon-collapsed" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M13.5 8a5.5 4.6 0 0 1-8.2 4L2.5 13l.9-2.6A4.6 4.6 0 1 1 13.5 8z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
        <span className="side-text">新建对话</span>
      </button>

      <button
        className="btn new-material-btn"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
        <span className="side-text">{uploading ? "上传中…" : "新建 / 上传教材"}</span>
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
          <span className="side-text">错题本</span>
        </button>
        <button
          className={`side-link ${navPage === "plan" ? "active" : ""}`}
          onClick={() => onNav("plan")}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          <span className="side-text">学习计划</span>
        </button>
      </nav>

      {/* 下部主体：我的教材 + 选中后缩进展示章目录（左侧 hairline 缩进线） */}
      <div className="sidebar-section-label">我的教材</div>
      <div className="sidebar-library">
        {materials.length === 0 ? (
          <p className="sidebar-empty">还没有教材</p>
        ) : (
          materials.map((m) => {
            const isActive = m.id === activeMaterialId;
            return (
              <div key={m.id} className="sidebar-library-item">
                <div className={`side-material ${isActive ? "active" : ""}`}>
                  {renamingId === m.id ? (
                    <input
                      className="rename-input compact"
                      value={renameValue}
                      autoFocus
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onRenameMaterial(m.id, renameValue);
                        if (e.key === "Escape") setRenamingId(null);
                      }}
                      onBlur={() => onRenameMaterial(m.id, renameValue)}
                    />
                  ) : (
                    <>
                      <button
                        className="side-material-name"
                        onClick={() => onSelectMaterial(m.id)}
                        title={dispName(m)}
                      >
                        {/* 极简 1px 灰色线框图标（Notion 风格，无 emoji） */}
                        {m.extension.toLowerCase() === "pdf" ? (
                          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="side-material-glyph">
                            <path d="M4 2.5h5.5L12 5v8.5H4V2.5z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
                            <path d="M9.5 2.5V5H12" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
                          </svg>
                        ) : (
                          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="side-material-glyph">
                            <path d="M3.5 3c1.2-.8 2.8-.8 4.5 0 1.7-.8 3.3-.8 4.5 0v9.5c-1.2-.8-2.8-.8-4.5 0-1.7-.8-3.3-.8-4.5 0V3z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
                            <path d="M8 3v9.5" stroke="currentColor" strokeWidth="1" />
                          </svg>
                        )}
                        <span className="side-text">{dispName(m)}</span>
                      </button>
                      <button
                        className="btn ghost rename-btn sm"
                        title="重命名"
                        aria-label={`重命名 ${dispName(m)}`}
                        onClick={() => {
                          setRenameValue(dispName(m));
                          setRenamingId(m.id);
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                          <path d="M11.5 2.5l2 2L6 12l-2.7.7L4 10l7.5-7.5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                        </svg>
                      </button>
                    </>
                  )}
                </div>
                {/* 选中教材 → 缩进章目录（1px 浅灰左边线作视觉分割） */}
                {isActive && chapters.length > 0 && (
                  <div className="sidebar-chapters-indent">
                    <div className="sidebar-materials">
                      {chapters.map((ch) => (
                        <button
                          key={ch.title}
                          className={`side-chapter ${location.pathname.includes(encodeURIComponent(ch.title)) ? "active" : ""}`}
                          onClick={() => onSelectNode(m, ch)}
                          title={ch.title}
                        >
                          <span className="side-text side-chapter-name">{ch.title}</span>
                          <span className="side-chapter-count">{ch.children?.length ?? 0}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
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
          <span className="side-text">设置</span>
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

const Sidebar = forwardRef<HTMLElement, React.ComponentProps<typeof SidebarInner>>(
  SidebarInner,
);
export default Sidebar;

/** 侧栏最近对话：读全局聊天 localStorage 最近 3 条，点击跳 /chat。 */
function RecentChats({ onOpen }: { onOpen: () => void }) {
  const items = (() => {
    try {
      const raw = localStorage.getItem("global_chat_history");
      const msgs = raw ? (JSON.parse(raw) as { role: string; content: string; at: number }[]) : [];
      return msgs
        .filter((m) => m.role === "user")
        .slice(-3)
        .reverse()
        .map((m) => ({ text: m.content.slice(0, 22), at: m.at }));
    } catch {
      return [];
    }
  })();
  if (items.length === 0) return null;
  return (
    <div className="sidebar-recent">
      <div className="sidebar-section-label">最近对话</div>
      {items.map((it, i) => (
        <button key={i} className="sidebar-recent-item" onClick={onOpen} title={it.text}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M13.5 8a5.5 4.6 0 0 1-8.2 4L2.5 13l.9-2.6A4.6 4.6 0 1 1 13.5 8z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          </svg>
          <span className="side-text">{it.text}</span>
        </button>
      ))}
    </div>
  );
}

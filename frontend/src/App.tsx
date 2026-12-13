import { useCallback, useEffect, useState, lazy, Suspense } from "react";
import {
  deleteMaterial,
  downloadUrl,
  getMaterial,
  listMaterials,
  parseMaterial,
  uploadMaterial,
} from "./api";
import PlanPage from "./PlanPage";
import Sidebar, { type NavPage } from "./Sidebar";
import TutorDoc from "./TutorDoc";
import SettingsPage from "./SettingsPage";
import WelcomeHome from "./WelcomeHome";
import WrongBookPage from "./WrongBookPage";
import { STATUS_LABEL } from "./status";
import type { KnowledgeNode, Material, ParseStatus } from "./types";

// 导图组件含 echarts（体积大），切到「导图」时才动态加载
const KnowledgeMap = lazy(() => import("./KnowledgeMap"));

/** 把字节数格式化成可读文本。 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(1)} ${units[i]}`;
}

function ParseBadge({ status }: { status: ParseStatus }) {
  return <span className={`parse-badge ${status}`}>{STATUS_LABEL[status]}</span>;
}

/** 分块解析进度条："3/11" → 进度条 + 百分比；无进度时显示通用提示。 */
function ParseProgress({ progress }: { progress: string }) {
  const m = /^(\d+)\/(\d+)$/.exec(progress ?? "");
  if (!m) {
    return <div className="overview-hint">正在解析教材，请稍候…</div>;
  }
  const done = Number(m[1]);
  const total = Number(m[2]);
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="parse-progress">
      <div className="parse-progress-bar">
        <div className="parse-progress-fill" style={{ width: `${percent}%` }} />
      </div>
      <span className="parse-progress-text">
        AI 正在逐章解析 {done}/{total} 块（{percent}%）
      </span>
    </div>
  );
}

/**
 * 章卡片网格：侧边栏点章后，主画布展示该章下的节/知识点卡片。
 * 卡片可点击 → 进入该知识点的 AI 讲解文档。
 */
function ChapterGrid({
  material,
  chapter,
  onSelectNode,
}: {
  material: Material;
  chapter: KnowledgeNode;
  onSelectNode: (node: KnowledgeNode) => void;
}) {
  const sections = chapter.children ?? [];
  return (
    <div className="chapter-grid-page">
      <header className="doc-head">
        <div className="doc-kicker">{material.original_name}</div>
        <h1 className="doc-title">{chapter.title}</h1>
        <p className="overview-sub">
          {chapter.summary || `本章共 ${sections.length} 个小节/知识点`}
        </p>
        {sections.length > 0 && (
          <button
            className="btn ghost"
            onClick={() => onSelectNode(chapter)}
          >
            讲解本章
          </button>
        )}
      </header>
      {sections.length === 0 ? (
        <p className="overview-hint">本章暂无下级内容，可点「讲解本章」直接学习。</p>
      ) : (
        <div className="chapter-grid">
          {sections.map((sec) => (
            <button
              key={sec.title}
              className="section-card"
              onClick={() => onSelectNode(sec)}
            >
              <span className="section-card-title">{sec.title}</span>
              {sec.summary && (
                <span className="section-card-summary">{sec.summary}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 教材概览（未选章时的主画布）：全屏导图 + 教材元信息。
 * 解析未完成/失败时给出对应提示。
 */
function MaterialOverview({
  material,
  onRetry,
  onSelectNode,
  onDelete,
}: {
  material: Material;
  onRetry: (id: number) => void;
  onSelectNode: (node: KnowledgeNode) => void;
  onDelete: (id: number) => void;
}) {
  const { parse_status: status, parse_error: err, knowledge_tree: tree } = material;

  return (
    <div className="overview">
      <header className="overview-head">
        <div className="overview-info">
          <h1 className="doc-title">{material.original_name}</h1>
          <p className="overview-sub">
            {formatSize(material.size)} · {material.extension} ·{" "}
            {new Date(material.created_at).toLocaleString()}
          </p>
        </div>
        <div className="overview-actions">
          <ParseBadge status={status} />
          <a
            className="btn ghost"
            href={downloadUrl(material.id)}
            download={material.original_name}
          >
            下载
          </a>
          <button className="btn ghost danger" onClick={() => onDelete(material.id)}>
            删除
          </button>
        </div>
      </header>

      {status === "processing" || status === "pending" ? (
        <ParseProgress progress={material.parse_progress} />
      ) : status === "failed" ? (
        <div className="overview-hint error-text">
          解析失败：{err || "未知错误"}
          <button className="btn-link" onClick={() => onRetry(material.id)}>
            重试
          </button>
        </div>
      ) : status === "skipped" ? (
        <div className="overview-hint">
          该类型暂不支持解析（当前支持 .txt / .md / .pdf / .docx）。
        </div>
      ) : !tree ? (
        <div className="overview-hint">暂无解析结果。</div>
      ) : (
        <>
          <p className="overview-hint">
            点击左侧章目录查看各节内容，或点卡片进入 AI 讲解；导图可折叠展开。
          </p>
          <div className="overview-map">
            <Suspense fallback={<div className="overview-hint">导图加载中…</div>}>
              <KnowledgeMap root={tree} onSelectNode={onSelectNode} />
            </Suspense>
          </div>
        </>
      )}
    </div>
  );
}

// 删除确认在 App 内处理，通过 props 传入 MaterialOverview

export default function App() {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeMaterialId, setActiveMaterialId] = useState<number | null>(null);
  const [activeNode, setActiveNode] = useState<KnowledgeNode | null>(null);
  const [activeChapter, setActiveChapter] = useState<KnowledgeNode | null>(null);
  const [navPage, setNavPage] = useState<NavPage>("study");
  const [collapsed, setCollapsed] = useState(false);
  // true = 沉浸式欢迎首页（无选中教材）；用户可点"主页"随时回来
  const [homeMode, setHomeMode] = useState(true);

  // Cmd/Ctrl + B 折叠/展开侧边栏
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setCollapsed((c) => !c);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 智能折叠：空白首页/上传中 → 收起（视线留给画布）；选中教材/功能页 → 展开
  useEffect(() => {
    if (homeMode) setCollapsed(true);
  }, [homeMode]);
  useEffect(() => {
    if (navPage !== "study" || activeMaterialId !== null) setCollapsed(false);
  }, [navPage, activeMaterialId]);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      setMaterials(await listMaterials());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 轮询：存在解析中的教材时，每 2 秒刷新列表，直到全部完成
  useEffect(() => {
    const hasPending = materials.some(
      (m) => m.parse_status === "processing" || m.parse_status === "pending",
    );
    if (!hasPending) return;
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [materials, refresh]);

  // 自动选中：非首页模式下，无选中（或选中已删）时默认指向第一份教材。
  // homeMode（欢迎页）时跳过——用户刻意清空，不能又被自动填回。
  useEffect(() => {
    if (materials.length === 0) {
      setActiveMaterialId(null);
      setActiveNode(null);
      setActiveChapter(null);
      return;
    }
    if (homeMode) return;
    if (activeMaterialId === null || !materials.some((m) => m.id === activeMaterialId)) {
      setActiveMaterialId(materials[0].id);
      setActiveNode(null);
      setActiveChapter(null);
    }
  }, [materials, activeMaterialId, homeMode]);

  const onPickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const m = await uploadMaterial(file);
        setActiveMaterialId(m.id);
        setActiveNode(null);
        setActiveChapter(null);
        setNavPage("study");
        setHomeMode(false);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const onDelete = async (id: number) => {
    if (!window.confirm("确定删除这份教材吗？")) return;
    try {
      setError(null);
      await deleteMaterial(id);
      if (activeMaterialId === id) {
        setActiveMaterialId(null);
        setActiveNode(null);
        setActiveChapter(null);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const onSelectMaterial = async (id: number) => {
    setNavPage("study");
    setActiveMaterialId(id);
    // 切换教材时清空当前章/知识点，回到该教材的导图概览
    setActiveNode(null);
    setActiveChapter(null);
    try {
      const fresh = await getMaterial(id);
      setMaterials((prev) => prev.map((m) => (m.id === id ? fresh : m)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const onRetry = async (id: number) => {
    try {
      setError(null);
      await parseMaterial(id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const activeMaterial = materials.find((m) => m.id === activeMaterialId) ?? null;

  /** 主画布内容：按 知识点 > 章 > 教材 > 空态 优先级决定 */
  function renderCanvas() {
    if (loading) return <div className="canvas-empty">加载中…</div>;

    if (navPage === "settings") return <SettingsPage />;
    if (navPage === "wrongbook") return <WrongBookPage />;
    if (navPage === "plan") return <PlanPage materials={materials} />;

    // 沉浸式欢迎首页（无选中教材 或 点了主页）
    if (homeMode || !activeMaterial) {
      return (
        <WelcomeHome
          uploading={uploading}
          hasMaterials={materials.length > 0}
          onUpload={(f) => void onPickFiles(f)}
          onOpenWrongBook={() => {
            setHomeMode(false);
            setNavPage("wrongbook");
          }}
          onOpenPlan={() => {
            setHomeMode(false);
            setNavPage("plan");
          }}
          onPickMaterial={(id) => {
            setHomeMode(false);
            void onSelectMaterial(id);
          }}
          materials={materials}
        />
      );
    }

    // 选中了章（侧边栏点击）→ 该章的节/知识点卡片网格
    if (activeChapter) {
      return (
        <ChapterGrid
          material={activeMaterial}
          chapter={activeChapter}
          onSelectNode={(node) => {
            // 点卡片 → 进入讲解文档；本章节点用 chapter 自身
            setActiveNode(node);
            setActiveChapter(null);
          }}
        />
      );
    }

    // 选中了知识点 → 沉浸式 AI 讲解文档
    if (activeNode) {
      return (
        <TutorDoc
          materialId={activeMaterial.id}
          nodeTitle={activeNode.title}
          materialName={activeMaterial.original_name}
          node={activeNode}
          onClose={() => setActiveNode(null)}
        />
      );
    }

    // 未选知识点 → 全屏导图概览
    return (
      <MaterialOverview
        material={activeMaterial}
        onRetry={onRetry}
        onSelectNode={setActiveNode}
        onDelete={(id) => void onDelete(id)}
      />
    );
  }

  return (
    <div className="app-shell">
      <Sidebar
        materials={materials}
        navPage={navPage}
        activeMaterialId={activeMaterialId}
        activeNodeTitle={activeChapter?.title ?? activeNode?.title ?? null}
        uploading={uploading}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        onUpload={(f) => void onPickFiles(f)}
        onSelectMaterial={(id) => void onSelectMaterial(id)}
        onSelectNode={(material, node) => {
          setNavPage("study");
          setActiveMaterialId(material.id);
          // 章级节点 → 卡片网格；节/知识点 → 讲解文档
          if (material.knowledge_tree?.children?.some((c) => c.title === node.title)) {
            setActiveChapter(node);
            setActiveNode(null);
          } else {
            setActiveChapter(null);
            setActiveNode(node);
          }
        }}
        onNav={(p) => {
          if (p === "home") {
            // 回到沉浸式欢迎页：清空选择，视线留给画布
            setHomeMode(true);
            setNavPage("study");
            setActiveMaterialId(null);
            setActiveNode(null);
            setActiveChapter(null);
            return;
          }
          setHomeMode(false);
          setNavPage(p);
          if (p !== "study") {
            setActiveNode(null);
            setActiveChapter(null);
          }
        }}
      />

      <main className="canvas">
        {error && <div className="error">{error}</div>}
        {renderCanvas()}
      </main>
    </div>
  );
}

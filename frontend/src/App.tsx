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

/**
 * 教材概览（未选知识点时的主画布）：全屏导图 + 教材元信息。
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
        <div className="overview-hint">正在解析教材，请稍候…</div>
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
            点击左侧知识树中的任意知识点，这里会展开 AI 讲解。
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
  const [navPage, setNavPage] = useState<NavPage>("study");
  const [collapsed, setCollapsed] = useState(false);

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

  // 自动选中：无选中（或选中已删）时，默认指向第一份教材
  useEffect(() => {
    if (materials.length === 0) {
      setActiveMaterialId(null);
      setActiveNode(null);
      return;
    }
    if (activeMaterialId === null || !materials.some((m) => m.id === activeMaterialId)) {
      setActiveMaterialId(materials[0].id);
      setActiveNode(null);
    }
  }, [materials, activeMaterialId]);

  const onPickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const m = await uploadMaterial(file);
        setActiveMaterialId(m.id);
        setActiveNode(null);
        setNavPage("study");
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
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const onSelectMaterial = async (id: number) => {
    setNavPage("study");
    setActiveMaterialId(id);
    // 切换教材时清空当前知识点，回到该教材的导图概览
    setActiveNode(null);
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

  /** 主画布内容：按 知识点 > 教材 > 空态 优先级决定 */
  function renderCanvas() {
    if (loading) return <div className="canvas-empty">加载中…</div>;

    if (navPage === "wrongbook") return <WrongBookPage />;
    if (navPage === "plan") return <PlanPage materials={materials} />;

    // 学习页
    if (!activeMaterial) {
      return (
        <div className="canvas-empty">
          <h2>开始你的学习</h2>
          <p>
            点击左侧「新建 / 上传教材」，上传 .txt / .md / .pdf / .docx 格式的教材，
            AI 会自动提取章节与知识点。
          </p>
        </div>
      );
    }

    // 选中了知识点 → 沉浸式 AI 讲解文档
    if (activeNode) {
      return (
        <TutorDoc
          materialId={activeMaterial.id}
          nodeTitle={activeNode.title}
          materialName={activeMaterial.original_name}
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
        activeNodeTitle={activeNode?.title ?? null}
        uploading={uploading}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        onUpload={(f) => void onPickFiles(f)}
        onSelectMaterial={(id) => void onSelectMaterial(id)}
        onSelectNode={(material, node) => {
          setNavPage("study");
          setActiveMaterialId(material.id);
          setActiveNode(node);
        }}
        onNav={(p) => {
          setNavPage(p);
          if (p !== "study") setActiveNode(null);
        }}
      />

      <main className="canvas">
        {error && <div className="error">{error}</div>}
        {renderCanvas()}
      </main>
    </div>
  );
}

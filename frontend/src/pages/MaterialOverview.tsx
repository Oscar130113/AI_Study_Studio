/**
 * 教材概览页（路由 /material/:id）：导图 + 元信息 + 重命名/删除/伴读入口。
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { lazy, Suspense } from "react";
import { BookOpen } from "lucide-react";
import { PressButton } from "../motion/components";
import { deleteMaterial, parseMaterial, renameMaterial, downloadUrl } from "../api";
import { useMaterials, dispName } from "../MaterialsContext";
import type { KnowledgeNode, Material } from "../types";

const KnowledgeMap = lazy(() => import("../KnowledgeMap"));

function ParseBadge({ status }: { status: string }) {
  const map: Record<string, string> = { done: "已解析", processing: "解析中", pending: "排队中", failed: "解析失败", skipped: "不支持" };
  return <span className={`parse-badge parse-${status}`}>{map[status] ?? status}</span>;
}

function ParseProgress({ progress }: { progress: string }) {
  return <div className="parse-progress"><div className="parse-progress-fill" style={{ width: progress }} /></div>;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${value.toFixed(1)} ${units[i]}`;
}

export default function MaterialOverview({ material }: { material: Material }) {
  const navigate = useNavigate();
  const { refresh, setError } = useMaterials();
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const { parse_status: status, parse_error: err, knowledge_tree: tree } = material;

  const onRetry = async () => {
    try { setError(null); await parseMaterial(material.id); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const onDelete = async () => {
    if (!window.confirm("确定删除这份教材吗？")) return;
    try { setError(null); await deleteMaterial(material.id); navigate("/home"); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const onRename = async (name: string) => {
    const clean = name.trim();
    setRenaming(false);
    if (!clean) return;
    try { setError(null); await renameMaterial(material.id, clean); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const onSelectNode = (node: KnowledgeNode) => {
    navigate(`/material/${material.id}/chat?node=${encodeURIComponent(node.title)}`);
  };

  return (
    <div className="overview">
      <header className="overview-head">
        <div className="overview-info">
          {renaming ? (
            <input
              className="rename-input"
              value={renameValue}
              autoFocus
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void onRename(renameValue);
                if (e.key === "Escape") setRenaming(false);
              }}
              onBlur={() => void onRename(renameValue)}
            />
          ) : (
            <div className="rename-wrap">
              <h1 className="doc-title">{dispName(material)}</h1>
              <button className="btn ghost rename-btn" title="重命名" aria-label="重命名教材"
                onClick={() => { setRenameValue(dispName(material)); setRenaming(true); }}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M11.5 2.5l2 2L6 12l-2.7.7L4 10l7.5-7.5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          )}
          <p className="overview-sub">
            {formatSize(material.size)} · {material.extension} · {new Date(material.created_at).toLocaleString()} · {material.original_name}
          </p>
        </div>
        <div className="overview-actions">
          <ParseBadge status={status} />
          <a className="btn ghost" href={downloadUrl(material.id)} download={material.original_name}>下载</a>
          {material.extension.toLowerCase().replace(".", "") === "pdf" && (
            <PressButton className="btn primary" onClick={() => navigate(`/material/${material.id}/pdf`)} title="AI 老师边讲边圈画重点">
              <BookOpen size={16} strokeWidth={1.5} aria-hidden="true" />
              教材伴读
            </PressButton>
          )}
          <button className="btn ghost danger" onClick={() => void onDelete()}>删除</button>
        </div>
      </header>

      {status === "processing" || status === "pending" ? (
        <ParseProgress progress={material.parse_progress} />
      ) : status === "failed" ? (
        <div className="overview-hint error-text">
          解析失败：{err || "未知错误"}
          <button className="btn-link" onClick={() => void onRetry()}>重试</button>
        </div>
      ) : status === "skipped" ? (
        <div className="overview-hint">该类型暂不支持解析（当前支持 .txt / .md / .pdf / .docx）。</div>
      ) : !tree ? (
        <div className="overview-hint">暂无解析结果。</div>
      ) : (
        <>
          <p className="overview-hint">点击左侧章目录查看各节内容，或点卡片进入 AI 讲解；导图可折叠展开。</p>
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

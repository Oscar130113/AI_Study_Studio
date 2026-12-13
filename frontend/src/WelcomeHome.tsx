import { useCallback, useRef, useState } from "react";
import type { Material } from "./types";

/**
 * 沉浸式欢迎首页：居中 Logo + 问候 + 胶囊快捷指令 + 全局大输入框。
 * 大输入框支持文本提问（回车跳转到对应处理）与文件拖拽（自动上传解析）。
 */
export default function WelcomeHome({
  uploading,
  hasMaterials,
  materials,
  onUpload,
  onOpenWrongBook,
  onOpenPlan,
  onPickMaterial,
}: {
  uploading: boolean;
  hasMaterials: boolean;
  materials: Material[];
  onUpload: (files: FileList | null) => void;
  onOpenWrongBook: () => void;
  onOpenPlan: () => void;
  onPickMaterial: (id: number) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  const [question, setQuestion] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  // 拖拽进入/离开嵌套计数（防子元素触发 flicker）
  const onDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current += 1;
    setDragOver(true);
  }, []);
  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setDragOver(false);
    }
  }, []);
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragOver(false);
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        onUpload(files);
      }
    },
    [onUpload],
  );

  /** 文本提问：把问题带给最匹配的教材讲解（简单路由：含"错题"走错题本，"计划"走计划，否则选第一本教材讲解）。 */
  function submitQuestion() {
    const q = question.trim();
    if (!q) return;
    const lower = q.toLowerCase();
    if (lower.includes("错题")) {
      onOpenWrongBook();
      return;
    }
    if (lower.includes("计划")) {
      onOpenPlan();
      return;
    }
    if (materials.length === 0) {
      setHint("还没有教材——先拖一份进来，或点上方上传。");
      return;
    }
    // 关键词匹配教材名，否则默认第一本
    const matched = materials.find((m) =>
      q.split(/\s+/).some((kw) => kw.length >= 2 && m.original_name.toLowerCase().includes(kw.toLowerCase())),
    );
    onPickMaterial((matched ?? materials[0]).id);
  }

  const hour = new Date().getHours();
  const greeting = hour < 6 ? "夜深了" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";

  return (
    <div
      className={`welcome ${dragOver ? "drag-over" : ""}`}
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="welcome-inner">
        <div className="welcome-logo" aria-hidden="true">
          学
        </div>
        <h1 className="welcome-greeting">
          {greeting}，今天想探索什么知识？
        </h1>
        <p className="welcome-sub">
          上传教材自动生成知识树，点击任意知识点开始 AI 伴学
        </p>

        {/* 胶囊快捷指令 */}
        <div className="welcome-quick">
          <button className="welcome-pill" onClick={() => fileRef.current?.click()}>
            ＋ 上传一本新教材
          </button>
          {hasMaterials && (
            <>
              <button className="welcome-pill" onClick={onOpenWrongBook}>
                复习我的错题本
              </button>
              <button className="welcome-pill" onClick={onOpenPlan}>
                生成今日学习计划
              </button>
            </>
          )}
        </div>

        {/* 全局大输入框 */}
        <div className={`welcome-box ${dragOver ? "active" : ""}`}>
          <textarea
            className="welcome-input"
            placeholder={
              dragOver
                ? "松开手指，开始上传解析…"
                : "直接提问（如：帮我复习全等三角形），或把教材文件拖到这里…"
            }
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitQuestion();
              }
            }}
          />
          <div className="welcome-box-foot">
            <span className="welcome-box-hint">
              回车发送 · Shift+回车换行 · 支持拖入 .txt / .md / .pdf / .docx
            </span>
            <button
              className="btn primary"
              onClick={submitQuestion}
              disabled={!question.trim() || uploading}
            >
              {uploading ? "解析中…" : "发送"}
            </button>
          </div>
        </div>

        {hint && <p className="welcome-hint">{hint}</p>}
        {uploading && <p className="welcome-hint">正在上传并解析教材，解析完成后自动打开…</p>}
      </div>

      <input
        ref={fileRef}
        type="file"
        multiple
        className="file-input"
        onChange={(e) => {
          onUpload(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

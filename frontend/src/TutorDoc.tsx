import { useEffect, useRef, useState, lazy, Suspense } from "react";
import { tutorExplain } from "./api";
import type { ChatTurn, KnowledgeNode } from "./types";
import FlashcardPanel from "./FlashcardPanel";

// PDF 渲染含 pdfjs（体积大），切到伴读视图才加载
const PdfReader = lazy(() => import("./PdfReader"));
const PdfErrorBoundary = lazy(() => import("./PdfErrorBoundary"));
import QuizPanel from "./QuizPanel";
import SpeakButton from "./SpeakButton";
import TypedQuizPanel from "./TypedQuizPanel";
import MarkdownContent from "./MarkdownContent";
import { ModeSwitch } from "./ModeSwitch";
import { useStudyMode } from "./useStudyMode";

type DocView = "chat" | "quiz-choice" | "quiz-typed" | "flashcards" | "pdf";

/**
 * 知识点 AI 讲解文档：直接铺在主画布上（不是抽屉）。
 * 支持多轮追问，可切换到知识点测评；底部固定追问输入框。
 */
export default function TutorDoc({
  materialId,
  nodeTitle,
  materialName,
  node,
  onClose,
}: {
  materialId: number;
  nodeTitle: string;
  materialName: string;
  /** 完整节点元数据（含 page 页码），PDF 伴读跳转用。 */
  node?: KnowledgeNode | null;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<DocView>("chat");
  const bottomRef = useRef<HTMLDivElement>(null);
  const { mode, change: changeMode } = useStudyMode();
  /** 切换模式后的一次性提示（"已切换模式，重新讲解"） */
  const [modeNotice, setModeNotice] = useState<string | null>(null);

  // 切换回答模式 → 清空历史并按新模式重新讲解（同知识点不混用两种模式）
  const onModeChange = (next: "self" | "tutor") => {
    void changeMode(next);
    setHistory([]);
    setError(null);
    setModeNotice(next === "self" ? "已切换到自学模式，正在重新讲解…" : "已切换到辅导模式，正在重新讲解…");
    void send("", [], next);
  };

  // 打开时自动发起首次讲解
  useEffect(() => {
    setHistory([]);
    setView("chat");
    setError(null);
    void send("", [], mode);
    // eslint-disable-next-line react-hooks/exact-deps
  }, [nodeTitle, materialId]);

  // 进入伴读视图：画布回到顶部（伴读是全宽分屏工作台，不需要讲解的滚动位置）
  useEffect(() => {
    if (view === "pdf") document.querySelector(".canvas")?.scrollTo({ top: 0 });
  }, [view]);

  // 新消息后滚动到底部
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [history, busy]);

  async function send(text: string, prior: ChatTurn[], modeOverride?: "self" | "tutor") {
    setBusy(true);
    setError(null);
    try {
      const reply = await tutorExplain(materialId, nodeTitle, text, prior, modeOverride ?? mode);
      setHistory([
        ...prior,
        { role: "user", content: text || `讲解「${nodeTitle}」` },
        { role: "assistant", content: reply.answer },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit() {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    void send(text, history, mode);
  }

  // 伴读视图独占画布（全宽全高分屏）；非伴读视图保持 708px 阅读排版
  if (view === "pdf" && node) {
    return (
      <div className="pdf-reader">
        <PdfErrorBoundary onExit={() => setView("chat")}>
          <Suspense fallback={<div className="quiz-loading">PDF 阅读器加载中…</div>}>
            <PdfReader
              materialId={materialId}
              materialName={materialName}
              node={node}
              onClose={() => setView("chat")}
            />
          </Suspense>
        </PdfErrorBoundary>
      </div>
    );
  }

  return (
    <div className="doc-view">
      <div className="doc-scroll">
        <article className="doc-page">
          <header className="doc-head">
            <div className="doc-kicker">{materialName}</div>
            <div className="doc-title-row">
              <h1 className="doc-title">{nodeTitle}</h1>
              <ModeSwitch onChanged={(m) => onModeChange(m)} />
            </div>
            <button className="btn ghost doc-back" onClick={onClose}>
              返回概览
            </button>
          </header>
          {modeNotice && (
            <div className="mode-notice" role="status">
              {modeNotice}
              <button className="mode-notice-close" onClick={() => setModeNotice(null)} aria-label="关闭提示">
                ×
              </button>
            </div>
          )}

          {view === "quiz-choice" && (
            <QuizPanel materialId={materialId} nodeTitle={nodeTitle} />
          )}
          {view === "quiz-typed" && (
            <TypedQuizPanel materialId={materialId} nodeTitle={nodeTitle} />
          )}
          {view === "flashcards" && (
            <FlashcardPanel
              materialId={materialId}
              nodeTitle={nodeTitle}
              materialName={materialName}
            />
          )}
          {view === "chat" && (
            <div className="doc-body">
              {error && <div className="tutor-error">{error}</div>}

              {history.length === 0 && !busy && !error && (
                <div className="tutor-empty">正在准备讲解…</div>
              )}

              {history.map((m, i) => (
                <section key={i} className={`doc-block ${m.role}`}>
                  {m.role === "assistant" && (
                    <div className="doc-ai-head">
                      <span className="doc-ai-avatar" aria-hidden="true">
                        学
                      </span>
                      <div className="doc-role-row">
                        <span className="doc-role">AI 老师</span>
                        <SpeakButton markdown={m.content} />
                      </div>
                    </div>
                  )}
                  {m.role === "user" && (
                    <div className="doc-role-row">
                      <span className="doc-role">你的追问</span>
                    </div>
                  )}
                  <div className="doc-content md">
                    {m.role === "assistant" ? (
                      <>
                        <MarkdownContent text={m.content} />
                        <div className="chat-msg-actions">
                          <button
                            className="chat-action"
                            title="复制"
                            onClick={() => void navigator.clipboard.writeText(m.content)}
                          >
                            复制
                          </button>
                        </div>
                      </>
                    ) : (
                      m.content
                    )}
                  </div>
                </section>
              ))}

              {busy && (
                <section className="doc-block assistant">
                  <div className="doc-content typing">正在思考…</div>
                </section>
              )}

              <div ref={bottomRef} />
            </div>
          )}
        </article>
      </div>

      {/* 底部固定追问栏（元宝式）：输入框内嵌工具胶囊行，圆形发送按钮 */}
      <div className="doc-composer">
        <div className="doc-composer-inner">
          {view !== "chat" ? (
            <button className="btn ghost" onClick={() => setView("chat")}>
              返回讲解
            </button>
          ) : (
            <div className="composer-shell">
              <textarea
                className="composer-input"
                rows={2}
                placeholder="继续追问…（Enter 发送，Shift+Enter 换行）"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    onSubmit();
                  }
                }}
              />
              <div className="composer-tools">
                <div className="composer-chips">
                  <button className="composer-chip" onClick={() => setView("quiz-choice")} disabled={busy} title="出几道选择题检验掌握度">
                    选择题
                  </button>
                  <button className="composer-chip" onClick={() => setView("quiz-typed")} disabled={busy} title="打字作答">
                    打字答题
                  </button>
                  <button className="composer-chip" onClick={() => setView("flashcards")} disabled={busy} title="生成记忆闪卡">
                    生成闪卡
                  </button>
                  {node && (
                    <button className="composer-chip" onClick={() => setView("pdf")} disabled={busy} title="AI 老师边讲边圈画重点">
                      教材伴读{node.page ? ` · P${node.page}` : ""}
                    </button>
                  )}
                </div>
                <button
                  className="chat-send"
                  onClick={onSubmit}
                  disabled={busy || !input.trim()}
                  title="发送（回车）"
                  aria-label="发送"
                >
                  {busy ? "…" : "↑"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

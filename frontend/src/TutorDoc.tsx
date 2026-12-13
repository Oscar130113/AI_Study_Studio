import { useEffect, useRef, useState } from "react";
import { tutorExplain } from "./api";
import type { ChatTurn } from "./types";
import QuizPanel from "./QuizPanel";
import MarkdownContent from "./MarkdownContent";

type DocView = "chat" | "quiz";

/**
 * 知识点 AI 讲解文档：直接铺在主画布上（不是抽屉）。
 * 支持多轮追问，可切换到知识点测评；底部固定追问输入框。
 */
export default function TutorDoc({
  materialId,
  nodeTitle,
  materialName,
  onClose,
}: {
  materialId: number;
  nodeTitle: string;
  materialName: string;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<DocView>("chat");
  const bottomRef = useRef<HTMLDivElement>(null);

  // 打开时自动发起首次讲解
  useEffect(() => {
    setHistory([]);
    setView("chat");
    setError(null);
    void send("", []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeTitle, materialId]);

  // 新消息后滚动到底部
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [history, busy]);

  async function send(text: string, prior: ChatTurn[]) {
    setBusy(true);
    setError(null);
    try {
      const reply = await tutorExplain(materialId, nodeTitle, text, prior);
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
    void send(text, history);
  }

  return (
    <div className="doc-view">
      <div className="doc-scroll">
        <article className="doc-page">
          <header className="doc-head">
            <div className="doc-kicker">{materialName}</div>
            <h1 className="doc-title">{nodeTitle}</h1>
            <button className="btn ghost doc-back" onClick={onClose}>
              返回概览
            </button>
          </header>

          {view === "quiz" ? (
            <QuizPanel materialId={materialId} nodeTitle={nodeTitle} />
          ) : (
            <div className="doc-body">
              {error && <div className="tutor-error">{error}</div>}

              {history.length === 0 && !busy && !error && (
                <div className="tutor-empty">正在准备讲解…</div>
              )}

              {history.map((m, i) => (
                <section key={i} className={`doc-block ${m.role}`}>
                  <div className="doc-role">{m.role === "assistant" ? "AI 讲解" : "你的追问"}</div>
                  <div className="doc-content md">
                    {m.role === "assistant" ? (
                      <MarkdownContent text={m.content} />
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

      {/* 底部固定追问栏 */}
      <div className="doc-composer">
        <div className="doc-composer-inner">
          {view === "quiz" ? (
            <button className="btn ghost" onClick={() => setView("chat")}>
              返回讲解
            </button>
          ) : (
            <>
              <textarea
                className="composer-input"
                rows={1}
                placeholder="继续追问…（例如：能再举个例子吗？）"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    onSubmit();
                  }
                }}
              />
              <button className="btn ghost" onClick={() => setView("quiz")} disabled={busy}>
                测试我
              </button>
              <button
                className="btn primary"
                onClick={onSubmit}
                disabled={busy || !input.trim()}
              >
                发送
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

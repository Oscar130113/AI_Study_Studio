import { useState } from "react";
import { generateFlashcards } from "./api";
import type { Flashcard } from "./types";
import MarkdownContent from "./MarkdownContent";

/**
 * 闪卡视图：生成 3 张 Q&A 闪卡，支持翻面与导出 Markdown。
 * 闪卡是即时产物（不落库），重新生成即覆盖。
 */
export default function FlashcardPanel({
  materialId,
  nodeTitle,
  materialName,
}: {
  materialId: number;
  nodeTitle: string;
  materialName: string;
}) {
  const [cards, setCards] = useState<Flashcard[] | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [flipped, setFlipped] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    setFlipped(new Set());
    try {
      const reply = await generateFlashcards(materialId, nodeTitle);
      setCards(reply.cards);
      setMarkdown(reply.markdown);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  function toggleFlip(i: number) {
    setFlipped((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  }

  function download() {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `闪卡-${nodeTitle}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (loading) return <div className="quiz-loading">正在生成闪卡…</div>;

  if (error) {
    return (
      <div className="tutor-error">
        {error}
        <button className="btn-link" onClick={() => void load()}>
          重试
        </button>
      </div>
    );
  }

  if (!cards) {
    return (
      <div className="flashcards-intro">
        <p className="overview-hint">
          把这个知识点做成 3 张问答闪卡：概念理解、方法应用、易错提醒各一张。
          可以翻面自测，也能导出成 Markdown 存进你的笔记。
        </p>
        <button className="btn primary" onClick={() => void load()}>
          生成闪卡
        </button>
      </div>
    );
  }

  return (
    <div className="flashcards">
      <div className="flashcards-toolbar">
        <span className="overview-hint">
          {materialName} · {nodeTitle} · {cards.length} 张
        </span>
        <button className="btn ghost" onClick={() => void load()}>
          重新生成
        </button>
        <button className="btn ghost" onClick={download}>
          导出 Markdown
        </button>
      </div>

      <div className="flashcard-list">
        {cards.map((c, i) => {
          const isFlipped = flipped.has(i);
          return (
            <button
              key={i}
              className={`flashcard ${isFlipped ? "flipped" : ""}`}
              onClick={() => toggleFlip(i)}
              title={isFlipped ? "点击看问题" : "点击看答案"}
            >
              <span className="flashcard-label">{isFlipped ? "答" : "问"}</span>
              <span className="flashcard-text md">
                <MarkdownContent text={isFlipped ? c.answer : c.question} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { generateTypedQuiz, gradeTypedQuiz } from "./api";
import type { TypedGenerateReply, TypedResult } from "./types";
import MarkdownContent from "./MarkdownContent";

/**
 * 单题卡片（memo）：某题输入只重渲染该题，其余题目 DOM 稳定不丢焦点。
 */
const TypedQuestionCard = memo(function TypedQuestionCard({
  q,
  value,
  onChange,
}: {
  q: { index: number; question: string };
  value: string;
  onChange: (index: number, text: string) => void;
}) {
  return (
    <div className="quiz-result">
      <div className="quiz-q md">
        <MarkdownContent text={`${q.index + 1}. ${q.question}`} />
      </div>
      <textarea
        className="typed-input"
        rows={4}
        placeholder="用自己的话写下你的回答…"
        value={value}
        onChange={(e) => onChange(q.index, e.target.value)}
      />
    </div>
  );
});

/**
 * 打字答题模式：AI 出情境题，学生文字作答，AI 判分并给引导性反馈。
 * 流程与选择题一致：快照判分（参考答案不下发）。
 */
export default function TypedQuizPanel({
  materialId,
  nodeTitle,
}: {
  materialId: number;
  nodeTitle: string;
}) {
  const [phase, setPhase] = useState<"loading" | "answering" | "graded">("loading");
  const [error, setError] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState<number | null>(null);
  const [reply, setReply] = useState<TypedGenerateReply | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [results, setResults] = useState<TypedResult[]>([]);
  const [score, setScore] = useState(0);
  const [maxScore, setMaxScore] = useState(0);
  const [grading, setGrading] = useState(false);
  // 过期响应守卫：并发出题请求时只有最新一次允许写状态（防止覆盖已作答内容）
  const loadSeqRef = useRef(0);
  // Hooks 规则：所有 hook 必须在任何提前 return 之前声明
  const onAnswerChange = useCallback((index: number, text: string) => {
    setAnswers((prev) => prev.map((a, i) => (i === index ? text : a)));
  }, []);

  async function load() {
    const seq = ++loadSeqRef.current;
    setPhase("loading");
    setError(null);
    try {
      const r = await generateTypedQuiz(materialId, nodeTitle);
      if (seq !== loadSeqRef.current) return; // 已被更新请求取代，丢弃
      setReply(r);
      setAttemptId(r.attempt_id);
      setAnswers(r.questions.map(() => ""));
      setPhase("answering");
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeTitle]);

  async function onSubmit() {
    if (attemptId === null || grading) return;
    if (answers.some((a) => !a.trim())) return;
    setGrading(true);
    setError(null);
    try {
      const r = await gradeTypedQuiz(materialId, attemptId, answers);
      setResults(r.results);
      setScore(r.score);
      setMaxScore(r.max_score);
      setPhase("graded");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGrading(false);
    }
  }

  if (phase === "loading") {
    return (
      <div className="quiz">
        {error ? (
          <div className="tutor-error">
            {error}
            <button className="btn-link" onClick={() => void load()}>
              重试
            </button>
          </div>
        ) : (
          <div className="quiz-loading">正在出题…</div>
        )}
      </div>
    );
  }

  if (phase === "graded" && reply) {
    return (
      <div className="quiz">
        <div className="quiz-score">
          得分 {score} / {maxScore}
        </div>
        {results.map((r) => (
          <div key={r.index} className="quiz-result">
            <div className="quiz-q md">
              <MarkdownContent text={`${r.index + 1}. ${r.question}`} />
            </div>
            <div className="typed-graded-answer">
              <span className="doc-role">你的作答</span>
              <div className="md">{r.student_answer || "（未作答）"}</div>
            </div>
            <div className="typed-feedback md">
              <span className="doc-role">老师反馈 · {r.score}/10 分</span>
              <MarkdownContent text={r.feedback} />
            </div>
            <div className="typed-ref md">
              <span className="doc-role">参考答案</span>
              <MarkdownContent text={r.ref_answer} />
            </div>
          </div>
        ))}
        <button className="btn ghost quiz-again" onClick={() => void load()}>
          再测一次
        </button>
      </div>
    );
  }

  // answering
  const allAnswered = reply ? answers.every((a) => a.trim()) : false;
  return (
    <div className="quiz">
      {error && <div className="tutor-error">{error}</div>}
      {reply?.questions.map((q) => (
        <TypedQuestionCard key={q.index} q={q} value={answers[q.index] ?? ""} onChange={onAnswerChange} />
      ))}
      <button
        className="btn primary quiz-again"
        onClick={() => void onSubmit()}
        disabled={!allAnswered || grading}
      >
        {grading ? "AI 批改中…" : allAnswered ? "提交作答" : "答完全部题目后提交"}
      </button>
    </div>
  );
}

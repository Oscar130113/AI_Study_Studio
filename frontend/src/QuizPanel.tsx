import { useEffect, useState } from "react";
import { generateQuiz, submitQuiz } from "./api";
import type { QuestionResult, QuizQuestion } from "./types";
import MarkdownContent from "./MarkdownContent";

type Phase = "loading" | "answering" | "result";

/** 测评视图：生成 3 道选择题 → 作答 → 评分与逐题解析。 */
export default function QuizPanel({
  materialId,
  nodeTitle,
}: {
  materialId: number;
  nodeTitle: string;
}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [attemptId, setAttemptId] = useState<number | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [picked, setPicked] = useState<string[]>([]); // 每题已选字母（"" 表示未选）
  const [results, setResults] = useState<QuestionResult[]>([]);
  const [score, setScore] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    setPhase("loading");
    setError(null);
    try {
      const reply = await generateQuiz(materialId, nodeTitle);
      setAttemptId(reply.attempt_id);
      setQuestions(reply.questions);
      setPicked(reply.questions.map(() => ""));
      setPhase("answering");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // 首次挂载自动出题
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeTitle]);

  async function onSubmit() {
    if (attemptId === null || submitting) return;
    if (picked.some((p) => !p)) return; // 全部作答才允许提交
    setSubmitting(true);
    setError(null);
    try {
      const reply = await submitQuiz(materialId, attemptId, picked);
      setResults(reply.results);
      setScore(reply.score);
      setPhase("result");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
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

  if (phase === "result") {
    const passed = score === questions.length;
    return (
      <div className="quiz">
        <div className={`quiz-score ${passed ? "good" : "bad"}`}>
          {passed ? "全部正确" : "得分"} {score} / {questions.length}
        </div>
        {results.map((r) => (
          <div key={r.index} className={`quiz-result ${r.correct ? "good" : "bad"}`}>
            <div className="quiz-q md">
              <MarkdownContent text={r.question} />
            </div>
            <div className="quiz-opts">
              {r.options.map((o) => (
                <div
                  key={o.label}
                  className={[
                    "quiz-opt",
                    o.label === r.correct_option ? "correct" : "",
                    o.label === r.user_option && !r.correct ? "wrong" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <b>{o.label}.</b> {o.text}
                </div>
              ))}
            </div>
            <div className="quiz-verdict">
              {r.correct ? "回答正确" : `你选了 ${r.user_option}，正确答案是 ${r.correct_option}`}
            </div>
            <div className="quiz-explanation md">
              <MarkdownContent text={r.explanation} />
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
  const allAnswered = picked.every((p) => p);
  return (
    <div className="quiz">
      {error && <div className="tutor-error">{error}</div>}
      {questions.map((q) => (
        <div key={q.index} className="quiz-result">
          <div className="quiz-q md">
            <MarkdownContent text={`${q.index + 1}. ${q.question}`} />
          </div>
          <div className="quiz-opts">
            {q.options.map((o) => (
              <label
                key={o.label}
                className={`quiz-opt clickable ${picked[q.index] === o.label ? "picked" : ""}`}
              >
                <input
                  type="radio"
                  name={`q${q.index}`}
                  checked={picked[q.index] === o.label}
                  onChange={() =>
                    setPicked((prev) => prev.map((p, i) => (i === q.index ? o.label : p)))
                  }
                />
                <b>{o.label}.</b> <MarkdownContent text={o.text} />
              </label>
            ))}
          </div>
        </div>
      ))}
      <button className="btn primary quiz-again" onClick={() => void onSubmit()} disabled={!allAnswered || submitting}>
        {submitting ? "提交中…" : allAnswered ? "提交答案" : "答完全部题目后提交"}
      </button>
    </div>
  );
}

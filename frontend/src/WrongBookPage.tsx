import { useEffect, useMemo, useState } from "react";
import { allWrongQuestions } from "./api";
import type { WrongQuestion } from "./types";
import MarkdownContent from "./MarkdownContent";

/** 重做模式状态：一题一选，本地判分（快照里已有正确答案）。 */
interface RedoState {
  picked: Record<number, string>; // 错题 id → 用户选项
  submitted: boolean;
}

export default function WrongBookPage() {
  const [items, setItems] = useState<WrongQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterId, setFilterId] = useState<number | "all">("all");
  const [expanded, setExpanded] = useState<Set<number>>(new Set()); // 查看解析的错题 id
  const [redo, setRedo] = useState<RedoState | null>(null); // null = 浏览模式

  useEffect(() => {
    void (async () => {
      try {
        setItems(await allWrongQuestions());
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // 教材筛选下拉的数据源（按教材去重，显示真实教材名）
  const materials = useMemo(() => {
    const map = new Map<number, string>();
    for (const w of items) {
      if (!map.has(w.material_id)) map.set(w.material_id, w.material_name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, label: name }));
  }, [items]);

  const filtered = useMemo(
    () => (filterId === "all" ? items : items.filter((w) => w.material_id === filterId)),
    [items, filterId],
  );

  function toggleExplain(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function startRedo() {
    setRedo({ picked: {}, submitted: false });
    setExpanded(new Set());
  }

  function exitRedo() {
    setRedo(null);
  }

  function pick(id: number, label: string) {
    if (redo?.submitted) return;
    setRedo((prev) => (prev ? { ...prev, picked: { ...prev.picked, [id]: label } } : prev));
  }

  function submitRedo() {
    setRedo((prev) => (prev ? { ...prev, submitted: true } : prev));
  }

  const redoList = redo ? filtered : [];
  const redoDone = redo ? redoList.every((w) => redo.picked[w.id]) : false;
  const redoCorrect = redo
    ? redoList.filter((w) => redo.picked[w.id] === w.correct_option).length
    : 0;

  if (loading) return <p className="empty">加载中…</p>;
  if (error) return <div className="error">{error}</div>;

  return (
    <section className="page-card">
      <header className="page-head">
        <h1>错题本</h1>
        <p>回顾做错的选择题，巩固薄弱知识点</p>
      </header>
      <div className="wrongbook-toolbar">
        <select
          className="wrongbook-filter"
          value={filterId}
          onChange={(e) => setFilterId(e.target.value === "all" ? "all" : Number(e.target.value))}
          disabled={redo !== null}
        >
          <option value="all">全部教材</option>
          {materials.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <span className="wrongbook-count">
          {redo?.submitted
            ? `本次重做：${redoCorrect} / ${redoList.length} 正确`
            : redo
              ? `重做中（已答 ${Object.keys(redo.picked).length} / ${redoList.length}）`
              : `共 ${filtered.length} 道错题`}
        </span>
        {redo === null ? (
          <button className="btn ghost" onClick={startRedo} disabled={filtered.length === 0}>
            重做错题
          </button>
        ) : (
          <>
            {redo.submitted ? (
              <button className="btn ghost" onClick={exitRedo}>
                结束重做
              </button>
            ) : (
              <button className="btn primary" onClick={submitRedo} disabled={!redoDone}>
                {redoDone ? "提交重做" : "答完全部题目后提交"}
              </button>
            )}
          </>
        )}
      </div>

      {filtered.length === 0 ? (
        <p className="empty">太棒了，没有错题！去知识点测评里挑战一下吧。</p>
      ) : (
        <ul className="wrong-list">
          {filtered.map((w) => {
            const userPick = redo?.picked[w.id];
            const isCorrect = redo?.submitted && userPick === w.correct_option;
            return (
              <li key={w.id} className={`wrong-item ${isCorrect === true ? "redo-good" : ""}`}>
                <div className="wrong-meta">
                  <span className="wrong-node">{w.node_title}</span>
                  <span className="wrong-date">{new Date(w.created_at).toLocaleString()}</span>
                </div>
                <div className="wrong-q md">
                  <MarkdownContent text={w.question} />
                </div>
                <div className="quiz-opts">
                  {w.options.map((o) => {
                    // 错题本始终标注：正确答案绿、用户当时的错选红。
                    // 重做模式下（未提交）不标注，避免提前泄露答案。
                    const cls = redo && !redo.submitted
                      ? ""
                      : o.label === w.correct_option
                        ? "correct"
                        : o.label === w.user_option
                          ? "wrong"
                          : "";
                    return (
                      <label
                        key={o.label}
                        className={[
                          "quiz-opt",
                          redo && !redo.submitted ? "clickable" : "",
                          redo && !redo.submitted && userPick === o.label ? "picked" : "",
                          cls,
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {redo && !redo.submitted && (
                          <input
                            type="radio"
                            name={`wq${w.id}`}
                            checked={userPick === o.label}
                            onChange={() => pick(w.id, o.label)}
                          />
                        )}
                        <b>{o.label}.</b> <MarkdownContent text={o.text} />
                      </label>
                    );
                  })}
                </div>

                {redo?.submitted ? (
                  <div className="quiz-verdict">
                    {isCorrect ? "本次答对" : `本次选了 ${userPick ?? "-"}，正确答案是 ${w.correct_option}`}
                  </div>
                ) : (
                  <div className="wrong-original">
                    当时的错选：{w.user_option} · 正确答案：{w.correct_option}
                  </div>
                )}

                {/* 解析：平滑展开（grid 0fr → 1fr），内容应用 Distill 阅读排版 */}
                <div
                  className={`explain-collapse ${
                    redo?.submitted || expanded.has(w.id) ? "open" : ""
                  }`}
                >
                  <div className="explain-collapse-inner">
                    <div className="explain-panel">
                      <MarkdownContent text={w.explanation} />
                    </div>
                  </div>
                </div>

                {!redo && (
                  <button
                    className="btn-link explain-toggle"
                    onClick={() => toggleExplain(w.id)}
                    aria-expanded={expanded.has(w.id)}
                  >
                    {expanded.has(w.id) ? "收起解析" : "查看解析"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}


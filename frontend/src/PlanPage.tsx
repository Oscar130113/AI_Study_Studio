import { useEffect, useState } from "react";
import { generatePlan, getActivePlan, togglePlanTask } from "./api";
import { useMaterials } from "./MaterialsContext";
import { MagnetGauge } from "./motion/MagnetGauge";
import type { PlanTask, StudyPlan } from "./types";

/** 教材展示名：优先 display_name（AI 书名/用户重命名），回落文件名。 */
export function dispName(m: { display_name?: string; original_name: string }): string {
  return (m.display_name || "").trim() || m.original_name;
}


const TASK_TYPE_LABEL: Record<PlanTask["task_type"], string> = {
  review: "复习",
  redo_wrong: "重做错题",
  quiz: "测评自检",
};

/** 单日任务组 */
function DayGroup({
  day,
  tasks,
  onToggle,
  busyId,
}: {
  day: number;
  tasks: PlanTask[];
  onToggle: (task: PlanTask) => void;
  busyId: number | null;
}) {
  const doneCount = tasks.filter((t) => t.done).length;
  const allDone = doneCount === tasks.length;
  return (
    <div className="plan-day">
      <div className="plan-day-head">
        <span className={`plan-day-badge ${allDone ? "good" : ""}`}>第 {day} 天</span>
        <span className="plan-day-progress">
          {doneCount} / {tasks.length}
        </span>
      </div>
      <ul className="plan-tasks">
        {tasks.map((t) => (
          <li key={t.id} className={`plan-task ${t.done ? "done" : ""}`}>
            <label className="plan-task-check">
              <input
                type="checkbox"
                checked={t.done}
                disabled={busyId === t.id}
                onChange={() => onToggle(t)}
              />
              <span className="plan-type">{TASK_TYPE_LABEL[t.task_type]}</span>
            </label>
            <span className="plan-task-title">{t.title}</span>
            {!!t.payload?.est_minutes && (
              <span className="plan-task-minutes">约 {t.payload.est_minutes} 分钟</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 学习计划页：生成/展示阶段任务表 + 打卡进度。 */
export default function PlanPage() {
  const { materials } = useMaterials();
  const [materialId, setMaterialId] = useState<number | null>(
    materials.length > 0 ? materials[0].id : null,
  );
  // materials 异步到货后补选第一个教材（useState 初值只取首渲染一次，直接依赖会漏）
  useEffect(() => {
    setMaterialId((cur) => cur ?? materials[0]?.id ?? null);
  }, [materials]);
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState(3);
  const [dailyMinutes, setDailyMinutes] = useState(30);
  const [preference, setPreference] = useState<"weak_first" | "progress_first">("weak_first");
  const [busyTaskId, setBusyTaskId] = useState<number | null>(null);

  // 切换教材时加载该教材的 active 计划
  useEffect(() => {
    if (materialId === null) return;
    setPlanLoading(true);
    setError(null);
    getActivePlan(materialId)
      .then(setPlan)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setPlanLoading(false));
  }, [materialId]);

  async function onGenerate() {
    if (materialId === null || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const reply = await generatePlan(materialId, days, dailyMinutes, preference);
      setPlan(reply.plan);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  }

  async function onToggleTask(task: PlanTask) {
    if (busyTaskId !== null) return;
    setBusyTaskId(task.id);
    setError(null);
    try {
      const updated = await togglePlanTask(task.id, !task.done);
      setPlan((prev) =>
        prev
          ? { ...prev, tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)) }
          : prev,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyTaskId(null);
    }
  }

  if (materials.length === 0) {
    return (
      <section className="page-card">
        <div className="canvas-empty">
          <h2>还没有教材</h2>
          <p>先在左侧上传并解析一份教材，再回来生成学习计划。</p>
        </div>
      </section>
    );
  }

  const sorted = plan ? [...plan.tasks].sort((a, b) => a.day - b.day || a.id - b.id) : [];
  const daysGroups = new Map<number, PlanTask[]>();
  for (const t of sorted) {
    if (!daysGroups.has(t.day)) daysGroups.set(t.day, []);
    daysGroups.get(t.day)!.push(t);
  }
  const total = sorted.length;
  const doneTotal = sorted.filter((t) => t.done).length;
  const percent = total === 0 ? 0 : Math.round((doneTotal / total) * 100);

  return (
    <section className="page-card">
      <header className="page-head">
        <h1>学习计划</h1>
        <p>AI 结合知识树与错题，为你安排每天的复习任务</p>
      </header>
      <div className="plan-toolbar">
        <select
          className="plan-material-select"
          value={materialId ?? ""}
          onChange={(e) => setMaterialId(Number(e.target.value))}
          disabled={generating}
        >
          {materials.map((m) => (
            <option key={m.id} value={m.id}>
              {dispName(m)}
            </option>
          ))}
        </select>
        <label className="plan-days">
          天数
          <input
            type="number"
            min={1}
            max={14}
            value={days}
            onChange={(e) => setDays(Math.max(1, Math.min(14, Number(e.target.value) || 3)))}
            disabled={generating}
          />
        </label>
        <label className="plan-days">
          每天时长
          <select
            className="plan-select"
            value={dailyMinutes}
            onChange={(e) => setDailyMinutes(Number(e.target.value))}
            disabled={generating}
          >
            <option value={15}>15 分钟</option>
            <option value={30}>30 分钟</option>
            <option value={60}>1 小时</option>
            <option value={90}>1.5 小时</option>
          </select>
        </label>
        <label className="plan-days">
          偏好
          <select
            className="plan-select"
            value={preference}
            onChange={(e) => setPreference(e.target.value as "weak_first" | "progress_first")}
            disabled={generating}
          >
            <option value="weak_first">优先补弱项</option>
            <option value="progress_first">优先赶进度</option>
          </select>
        </label>
        <button className="btn primary" onClick={() => void onGenerate()} disabled={generating}>
          {generating ? "AI 规划中…（约 10-30 秒）" : plan ? "重新生成计划" : "生成学习计划"}
        </button>
      </div>

      {error && <div className="error">{error}</div>}
      {planLoading && <p className="empty">加载计划中…</p>}

      {!planLoading && !plan && !generating && !error && (
        <p className="empty">
          该教材还没有学习计划。点上面的「生成学习计划」，AI 会结合知识树与你的错题安排每天的任务。
        </p>
      )}

      {plan && (
        <>
          <div className="plan-head">
            <h3 className="plan-title">{plan.title}</h3>
            {plan.advice && <p className="plan-advice">{plan.advice}</p>}
            <div className="plan-progress">
              <div className="plan-progress-bar">
                <div className="plan-progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <span className="plan-progress-text">
                {doneTotal} / {total} 已打卡（{percent}%）
              </span>
            </div>
            <MagnetGauge
              points={[...daysGroups.entries()].map(([, tasks]) =>
                Math.round((tasks.filter((t) => t.done).length / Math.max(1, tasks.length)) * 100),
              )}
              max={100}
              format={(v) => `${Math.round(v)}% 完成`}
            />
          </div>
          {[...daysGroups.entries()].map(([day, tasks]) => (
            <DayGroup key={day} day={day} tasks={tasks} onToggle={(t) => void onToggleTask(t)} busyId={busyTaskId} />
          ))}
        </>
      )}
    </section>
  );
}

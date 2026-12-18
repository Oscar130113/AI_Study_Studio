"""学习计划服务。

基于某本教材的知识树 + 该教材的错题本，调用 DeepSeek 生成
“阶段学习任务表”：每天复习哪些知识点、重做哪些错题、做哪组测评。

数据流：
1. collect_context：汇总素材 —— 知识树（含每节点 summary）、
   错题统计（按 node_title 分组计数）、已提交测评的得分；
2. DeepSeek（JSON 模式）输出结构化任务表（按天分组，任务类型受限）；
3. 落库：StudyPlan（标题/建议/天数）+ StudyTask（一天多条，可打卡）。

打卡（toggle_task）不调模型：直接翻转 done 状态并记录时间。
"""
from __future__ import annotations

import json
import logging
from collections import Counter
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .database import SessionLocal
from .deepseek_client import DeepSeekError, chat_json
from .tutor import load_tree

logger = logging.getLogger(__name__)

_PLAN_SYSTEM = (
    "你是一名学习规划师。请根据学生的教材知识结构和错题情况，"
    "制定一份可执行的阶段复习计划。只输出 JSON，不要输出多余文字。"
)

_PLAN_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "title": "计划标题（如：三角形 5 天补弱计划）",
  "advice": "整体建议，3-4 句：先补什么、再练什么、最后怎么检验",
  "tasks": [
    {
      "day": 1,
      "task_type": "redo_wrong",
      "title": "重做「13.2 与三角形有关的线段」的 2 道错题",
      "node_title": "13.2 与三角形有关的线段",
      "wrong_count": 2,
      "est_minutes": 15
    },
    {
      "day": 1,
      "task_type": "review",
      "title": "复习 13.3 三角形的内角与外角：内角和定理与推论",
      "node_title": "13.3 三角形的内角与外角",
      "wrong_count": 0,
      "est_minutes": 15
    }
  ]
}
要求：
1. 按天组织任务（day 从 1 开始），总天数不超过给定的阶段天数。
2. 每天所有任务的 est_minutes 总和 ≤ 用户给定的每日时长（分钟数）。
3. est_minutes 是预估耗时（整数分钟），与 title 描述的具体内容量匹配
   （如“重做2道错题”约10-15分钟，“复习一节的三个定理”约15-20分钟）。
4. task_type 只能是：review（复习知识点）/ redo_wrong（重做错题）/ quiz（做一组测评自检）。
5. node_title 必须来自给定的知识树节点或错题涉及的知识点，不要编造。
6. 学习偏好：weak_first = 优先安排有错题、测验得分低的知识点；
   progress_first = 优先按教材章节顺序推进，错题穿插安排。
7. title 要具体到能直接执行（写清节名、题型、数量），不要写“复习第一章”这种空话。
8. 最后一天安排一个 quiz 任务做整体自检。"""


def collect_context(db: Session, material_id: int) -> str:
    """汇总生成计划所需的素材（知识树摘要 + 错题统计）。"""
    tree = load_tree(db, material_id)

    # 知识树只保留 title/summary 骨架，避免全文过长
    def slim(node: dict[str, Any], depth: int) -> dict[str, Any]:
        out: dict[str, Any] = {"title": node.get("title", "")}
        summary = (node.get("summary") or "").strip()
        if summary:
            out["summary"] = summary
        children = node.get("children") or []
        if children and depth < 4:
            out["children"] = [slim(c, depth + 1) for c in children]
        return out

    # 错题按知识点分组统计
    wrong_rows = db.scalars(
        select(models.WrongQuestion).where(models.WrongQuestion.material_id == material_id)
    ).all()
    wrong_counter = Counter(w.node_title for w in wrong_rows)

    # 已提交测评的历史得分（供 AI 判断薄弱点）
    attempts = db.scalars(
        select(models.QuizAttempt).where(
            models.QuizAttempt.material_id == material_id,
            models.QuizAttempt.status == "submitted",
        )
    ).all()
    attempt_stats = [{"node": a.node_title, "score": a.score, "total": a.total} for a in attempts]

    context = {
        "knowledge_tree": slim(tree, 0),
        "wrong_questions": [
            {"node": node, "count": count} for node, count in wrong_counter.most_common()
        ],
        "quiz_history": attempt_stats,
    }
    return json.dumps(context, ensure_ascii=False)


def _parse_plan(raw: str, duration_days: int, daily_minutes: int = 30) -> tuple[str, str, list[dict[str, Any]]]:
    """解析模型输出，做结构与取值兜底。返回 (title, advice, tasks)。"""
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("模型输出不是 JSON 对象")

    title = str(data.get("title") or "学习计划").strip()[:200]
    advice = str(data.get("advice") or "").strip()
    tasks_raw = data.get("tasks")
    if not isinstance(tasks_raw, list) or not tasks_raw:
        raise ValueError("模型输出缺少 tasks 数组")

    valid_types = {"review", "redo_wrong", "quiz"}
    tasks: list[dict[str, Any]] = []
    for t in tasks_raw:
        if not isinstance(t, dict):
            continue
        day = t.get("day")
        try:
            day_i = int(day)
        except (TypeError, ValueError):
            continue
        if not (1 <= day_i <= duration_days):
            continue
        ttype = str(t.get("task_type") or "review")
        if ttype not in valid_types:
            ttype = "review"
        title_t = str(t.get("title") or "").strip()
        if not title_t:
            continue
        est = t.get("est_minutes")
        try:
            est_i = max(5, min(120, int(est)))
        except (TypeError, ValueError):
            est_i = 15
        tasks.append(
            {
                "day": day_i,
                "task_type": ttype,
                "title": title_t,
                "payload": json.dumps(
                    {
                        "node_title": str(t.get("node_title") or "").strip(),
                        "wrong_count": int(t.get("wrong_count") or 0),
                        "est_minutes": est_i,
                    },
                    ensure_ascii=False,
                ),
            }
        )
    if not tasks:
        raise ValueError("未能从模型输出解析出有效任务")
    # 钳位：每天总耗时不超过 daily_minutes 的 1.5 倍（模型偶尔超排）
    by_day: dict[int, int] = {}
    for t in tasks:
        payload = json.loads(t["payload"])
        by_day[t["day"]] = by_day.get(t["day"], 0) + payload["est_minutes"]
    for day, total in by_day.items():
        if total > daily_minutes * 1.5:
            overflow = total - daily_minutes
            for t in tasks:
                if t["day"] != day or overflow <= 0:
                    continue
                payload = json.loads(t["payload"])
                cut = min(payload["est_minutes"] - 5, overflow)
                if cut > 0:
                    payload["est_minutes"] -= cut
                    overflow -= cut
                    t["payload"] = json.dumps(payload, ensure_ascii=False)
    return title, advice, tasks


def generate_plan(
    material_id: int,
    duration_days: int,
    daily_minutes: int = 30,
    preference: str = "weak_first",
) -> models.StudyPlan:
    """生成一份定制化学习计划并落库（旧 active 计划自动归档）。

    daily_minutes: 每天学习时长（分钟），任务总量按它分配；
    preference: weak_first（优先补弱项）| progress_first（优先赶进度）。
    """
    db = SessionLocal()
    try:
        material = db.get(models.Material, material_id)
        if material is None:
            raise ValueError("教材不存在")

        context = collect_context(db, material_id)
        pref_desc = (
            "优先补弱项：把错题多、测验得分低的知识点排在最前面，集中攻克。"
            if preference == "weak_first"
            else "优先赶进度：按教材章节顺序推进，错题穿插在当天复习之后重做。"
        )
        prompt = (
            f"请为教材《{material.display_name or material.original_name}》制定一份 "
            f"{duration_days} 天的复习计划。\n"
            f"学生每天可投入约 {daily_minutes} 分钟。\n"
            f"学习偏好：{pref_desc}\n\n"
            f"{_PLAN_FORMAT}\n\n学生学习素材（JSON）：\n{context}"
        )
        raw = chat_json(
            prompt,
            system=_PLAN_SYSTEM + (
                ("\n\n" + custom_instructions_snippet()) if custom_instructions_snippet() else ""
            ),
            timeout=180.0,
            temperature=0.4,  # 计划要稳定可执行，压低发散
        )
        title, advice, tasks = _parse_plan(raw, duration_days, daily_minutes)

        # 旧 active 计划归档（保留历史，不做物理删除）
        for old in db.scalars(
            select(models.StudyPlan).where(
                models.StudyPlan.material_id == material_id,
                models.StudyPlan.status == "active",
            )
        ):
            old.status = "archived"

        plan = models.StudyPlan(
            material_id=material_id,
            title=title,
            advice=advice,
            duration_days=duration_days,
            status="active",
        )
        db.add(plan)
        db.flush()  # 拿到 plan.id
        for t in tasks:
            db.add(models.StudyTask(plan_id=plan.id, **t))
        db.commit()
        db.refresh(plan)
        # 会话关闭前把 tasks 加载好，避免路由层访问时 DetachedInstanceError
        _ = plan.tasks
        return plan
    except DeepSeekError:
        raise
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        logger.warning("generate_plan 失败（material %s）: %s", material_id, exc)
        raise ValueError(f"学习计划生成失败：{exc}") from exc
    finally:
        db.close()


def get_active_plan(material_id: int) -> models.StudyPlan | None:
    """取某教材当前生效的学习计划（含任务，按天/序排列）。"""
    db = SessionLocal()
    try:
        plan = db.scalar(
            select(models.StudyPlan)
            .where(
                models.StudyPlan.material_id == material_id,
                models.StudyPlan.status == "active",
            )
            .order_by(models.StudyPlan.created_at.desc())
            .limit(1)
        )
        if plan is None:
            return None
        # 触发加载任务列表（避免会话关闭后 lazy load 失败）
        _ = plan.tasks
        return plan
    finally:
        db.close()


def toggle_task(task_id: int, done: bool) -> models.StudyTask:
    """打卡/取消打卡一条任务。"""
    db = SessionLocal()
    try:
        task = db.get(models.StudyTask, task_id)
        if task is None:
            raise ValueError("任务不存在")
        task.done = done
        task.done_at = datetime.now(timezone.utc) if done else None
        db.commit()
        db.refresh(task)
        _ = task.payload

        # 数据回写：打卡同步到知识点的 .md 文件（fail-soft）
        try:
            plan = db.get(models.StudyPlan, task.plan_id)
            material = db.get(models.Material, plan.material_id) if plan else None
            if plan and material is not None:
                node_title = ""
                try:
                    payload = json.loads(task.payload) if task.payload else {}
                    node_title = str(payload.get("node_title") or "").strip()
                except (json.JSONDecodeError, TypeError):
                    node_title = ""
                if node_title:
                    from .obsidian import update_node_file

                    update_node_file(
                        material.original_name,
                        node_title,
                        mastery_delta=10 if done else -10,  # 打卡 +10 / 取消 -10
                        log_entry=f"计划打卡：{task.title[:50]}" if done else None,
                    )
        except Exception:  # noqa: BLE001 - 回写失败不影响打卡
            logger.warning("打卡回写 .md 失败（task %s）", task_id, exc_info=True)

        return task
    finally:
        db.close()


def list_plans(material_id: int) -> list[models.StudyPlan]:
    """某教材的全部计划（含归档），时间倒序。"""
    db = SessionLocal()
    try:
        plans = list(
            db.scalars(
                select(models.StudyPlan)
                .where(models.StudyPlan.material_id == material_id)
                .order_by(models.StudyPlan.created_at.desc())
            )
        )
        for p in plans:
            _ = p.tasks
        return plans
    finally:
        db.close()

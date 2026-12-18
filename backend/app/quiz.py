"""知识点测评服务。

围绕某个知识点生成初中难度的选择题，提交后判分并把错题写入错题本。

流程：
1. generate_quiz：读知识树拿节点上下文 → 调 DeepSeek（JSON 模式）生成
   3 道选择题 → 完整快照（含答案/解析）存入 quiz_attempts 表 →
   剥离答案后连同 attempt_id 返回前端；
2. submit_quiz：前端带 attempt_id + 用户选项 → 后端回查快照判分 →
   错题写入 wrong_questions 表 → 回填得分 → 返回逐题解析。

答案不下发前端，判分以后端快照为准（防作弊、可回看）。
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .database import SessionLocal
from .deepseek_client import DeepSeekError, chat_json
from .schemas import (
    QuestionResult,
    QuizOption,
    QuizQuestion,
    QuizSubmitReply,
)
from .tutor import _context_block, load_tree
from .json_utils import safe_loads
from .settings import custom_instructions_snippet, deepseek_params, load_settings

logger = logging.getLogger(__name__)

_QUIZ_SYSTEM = (
    "你是一名严谨的学科辅导老师，正在为学生出练习题。"
    "题目必须严格围绕给定的知识点上下文与该学科内容，"
    "不要生成与学科学习无关的题目或内容。"
    "题干涉及数学公式时使用 LaTeX 记号（行内 \\(...\\)，独立 \\[...\\]）。"
    "只输出 JSON，不要输出任何解释或多余文字。"
)

_QUIZ_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "questions": [
    {
      "question": "题干（一两句话，可直接考查概念或给一小段情境）",
      "options": [
        {"label": "A", "text": "选项内容"},
        {"label": "B", "text": "选项内容"},
        {"label": "C", "text": "选项内容"},
        {"label": "D", "text": "选项内容"}
      ],
      "answer": "正确选项字母",
      "explanation": "解析：为什么选这个、其他选项错在哪，2-3 句"
    }
  ]
}
要求：
1. 恰好 3 道题，难度相当（初中水平），每题 4 个选项且只有一个正确答案。
2. 题目必须围绕给定的知识点，能用教材上下文中的内容作答。
3. 正确选项的字母要随机分布，不要都集中在 A。
4. 干扰项要合理（常见的误解或易错点），不要明显荒谬的选项。"""

_LABELS = ("A", "B", "C", "D")


def _node_context(tree: dict[str, Any], node_title: str) -> str:
    """取目标节点上下文；找不到时给出可用的降级提示。"""
    context = _context_block(tree, node_title)
    if "未在教材结构中找到" in context:
        return f"知识点：{node_title}"
    return context


def _normalize_label(value: Any) -> str:
    """把模型给出的选项字母规整为 A-D；非法返回空串。"""
    if not isinstance(value, str):
        return ""
    m = re.search(r"[A-Da-d]", value)
    return m.group(0).upper() if m else ""


def _parse_questions(raw: str) -> list[dict[str, Any]]:
    """解析模型输出的 JSON，做结构兜底。"""
    strict = load_settings().get("json_strictness") == "严格"
    data = safe_loads(raw, strict=strict)
    if not isinstance(data, dict):
        raise ValueError("模型输出不是 JSON 对象")
    questions = data.get("questions")
    if not isinstance(questions, list) or not questions:
        raise ValueError("模型输出缺少 questions 数组")
    return [q for q in questions if isinstance(q, dict)]


def _model_to_quiz(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """把模型输出规整成标准题目列表（含答案），过滤无效题。"""
    quizzes: list[dict[str, Any]] = []
    for q in items[:3]:
        opts_raw = q.get("options") or []
        options: list[QuizOption] = []
        for j, opt in enumerate(opts_raw[:4]):
            if isinstance(opt, dict):
                label = _normalize_label(opt.get("label")) or _LABELS[j]
                text = str(opt.get("text") or "").strip()
            else:
                label = _LABELS[j]
                text = str(opt).strip()
            if text:
                options.append(QuizOption(label=label, text=text))

        stem = str(q.get("question") or "").strip()
        answer = _normalize_label(q.get("answer"))
        explanation = str(q.get("explanation") or "").strip()
        # 有效性：题干、至少 2 个选项、答案必须是其中之一的 label
        labels = {o.label for o in options}
        if not stem or len(options) < 2 or answer not in labels:
            continue
        quizzes.append(
            {
                "question": stem,
                "options": [o.model_dump() for o in options],
                "answer": answer,
                "explanation": explanation or "（暂无解析）",
            }
        )
    if not quizzes:
        raise ValueError("未能从模型输出解析出有效题目")
    return quizzes


def generate_quiz(material_id: int, node_title: str) -> tuple[int, list[QuizQuestion]]:
    """生成 3 道围绕该知识点的选择题，返回 (attempt_id, 不含答案的题目)。"""
    db = SessionLocal()
    try:
        tree = load_tree(db, material_id)
        context = _node_context(tree, node_title)
        prompt = (
            f"请围绕知识点「{node_title}」出 3 道初中难度的选择题。\n\n"
            f"{_QUIZ_FORMAT}\n\n知识点上下文：\n{context}"
        )
        params = deepseek_params()
        raw = chat_json(
            prompt,
            system=_QUIZ_SYSTEM + (
                ("\n\n" + custom_instructions_snippet()) if custom_instructions_snippet() else ""
            ),
            model=params["model"],
            temperature=params["temperature"],
            max_tokens=params["max_tokens"],
        )
        quizzes = _model_to_quiz(_parse_questions(raw))

        # 完整快照（含答案）入库，答案不下发
        attempt = models.QuizAttempt(
            material_id=material_id,
            node_title=node_title,
            questions_json=json.dumps(quizzes, ensure_ascii=False),
            status="pending",
            total=len(quizzes),
        )
        db.add(attempt)
        db.commit()
        db.refresh(attempt)

        questions = [
            QuizQuestion(index=i, question=q["question"], options=[QuizOption(**o) for o in q["options"]])
            for i, q in enumerate(quizzes)
        ]
        return attempt.id, questions
    except DeepSeekError:
        raise
    except (ValueError, KeyError, TypeError) as exc:
        logger.warning("generate_quiz 失败（material %s, node %s）: %s", material_id, node_title, exc)
        raise ValueError(f"题目生成失败：{exc}") from exc
    finally:
        db.close()


def submit_quiz(material_id: int, attempt_id: int, answers: list[str]) -> QuizSubmitReply:
    """按 attempt 快照判分，错题入库，返回逐题结果。"""
    db = SessionLocal()
    try:
        attempt = db.get(models.QuizAttempt, attempt_id)
        if attempt is None or attempt.material_id != material_id:
            raise ValueError("测评不存在或不属于该教材")
        if attempt.status != "pending":
            raise ValueError("该测评已提交过，请重新生成")

        quizzes: list[dict[str, Any]] = json.loads(attempt.questions_json)
        if len(answers) != len(quizzes):
            raise ValueError("答案数量与题目数量不一致")

        results: list[QuestionResult] = []
        wrong = 0
        wrong_entries: list[str] = []
        for i, (q, user_raw) in enumerate(zip(quizzes, answers)):
            user = _normalize_label(user_raw)
            correct_opt = q["answer"]
            is_correct = user == correct_opt
            if not is_correct:
                wrong += 1
                wrong_entries.append(
                    f"答错：{q['question'][:40]}（选 {user or '-'}，正确 {correct_opt}）"
                )
                db.add(
                    models.WrongQuestion(
                        material_id=material_id,
                        node_title=attempt.node_title,
                        question=q["question"],
                        options=json.dumps(q["options"], ensure_ascii=False),
                        correct_option=correct_opt,
                        user_option=user or "-",
                        explanation=q.get("explanation") or "",
                    )
                )
            results.append(
                QuestionResult(
                    index=i,
                    question=q["question"],
                    options=[QuizOption(**o) for o in q["options"]],
                    user_option=user or "-",
                    correct_option=correct_opt,
                    correct=is_correct,
                    explanation=q.get("explanation") or "",
                )
            )

        score = len(quizzes) - wrong
        attempt.status = "submitted"
        attempt.score = score
        db.commit()

        # 数据回写：把本次测评结果同步到知识点的 .md 文件（fail-soft）
        try:
            material = db.get(models.Material, material_id)
            if material is not None:
                from .obsidian import update_node_file

                from datetime import datetime, timezone

                today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
                # 掌握度：答对 +5 / 答错 -5
                delta = (len(quizzes) - wrong) * 5 - wrong * 5
                summary = f"测评 {score}/{len(quizzes)}"
                update_node_file(
                    material.original_name,
                    attempt.node_title,
                    mastery_delta=delta,
                    log_entry=f"{today} 测评：{summary}",
                    wrong_entry="；".join(wrong_entries) if wrong_entries else None,
                )
        except Exception:  # noqa: BLE001 - 回写失败不影响判分
            logger.warning("测评回写 .md 失败（material %s, node %s）", material_id, attempt.node_title, exc_info=True)

        return QuizSubmitReply(
            attempt_id=attempt_id,
            score=score,
            total=len(quizzes),
            wrong_count=wrong,
            results=results,
        )
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        logger.warning("submit_quiz 失败（attempt %s）: %s", attempt_id, exc)
        raise ValueError(str(exc)) from exc
    finally:
        db.close()


def list_wrong_questions(material_id: int | None = None) -> list[dict[str, Any]]:
    """查询错题本（可选按教材过滤），时间倒序；附带来源教材名。

    返回 dict 而非 ORM 对象：material_name 是关联出来的冗余字段，
    由本函数组装后交给 Pydantic 输出。
    """
    db = SessionLocal()
    try:
        stmt = select(models.WrongQuestion)
        if material_id is not None:
            stmt = stmt.where(models.WrongQuestion.material_id == material_id)
        stmt = stmt.order_by(models.WrongQuestion.created_at.desc(), models.WrongQuestion.id.desc())
        rows = list(db.scalars(stmt).all())

        # 收集涉及的教材名，一次性查出，避免 N+1
        mat_ids = {w.material_id for w in rows}
        names: dict[int, str] = {}
        if mat_ids:
            for m in db.scalars(
                select(models.Material).where(models.Material.id.in_(mat_ids))
            ):
                names[m.id] = m.original_name

        result: list[dict[str, Any]] = []
        for w in rows:
            d = {
                "id": w.id,
                "material_id": w.material_id,
                "material_name": names.get(w.material_id, f"教材 #{w.material_id}"),
                "node_title": w.node_title,
                "question": w.question,
                "options": w.options,
                "correct_option": w.correct_option,
                "user_option": w.user_option,
                "explanation": w.explanation,
                "created_at": w.created_at,
            }
            result.append(d)
        return result
    finally:
        db.close()

"""打字答题（文字追问测评）服务。

与选择题测评互补：AI 给出情境开放题，学生用文字作答，
AI 按参考答案与要点给出 0-10 分和引导性反馈。

流程与选择题一致（快照判分，答案不下发）：
1. generate：读知识树上下文 → DeepSeek 生成 2 道情境题
   （题干 + 参考答案 + 关键要点）→ 存 TypedAttempt 快照 →
   只下发题干；
2. grade：学生答案 + 快照回查 → DeepSeek 逐题判分（0-10 分 +
   反馈语）→ 回填得分 → 返回逐题反馈。

反馈遵循苏格拉底风格：肯定对的思路，指出缺口，给一个追问。
"""
from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy.orm import Session

from . import models
from .database import SessionLocal
from .deepseek_client import DeepSeekError, chat_json
from .json_utils import safe_loads
from .settings import deepseek_params, load_settings, persona_snippet, custom_instructions_snippet
from .tutor import _context_block, load_tree

logger = logging.getLogger(__name__)

_TYPED_SYSTEM = (
    "你是一名学科辅导老师，正在给初中生出情境式的文字问答题。"
    "题目要求：给出一个贴近生活的小情境，让学生用该知识点的原理解释或计算，"
    "开放作答（不是选择题），答案能用教材上下文的内容支撑。"
    "题目涉及数学公式时使用 LaTeX 记号（行内 \\(...\\)，独立 \\[...\\]）。"
    "全程使用中文。只输出 JSON，不要输出任何解释或多余文字。"
)

_TYPED_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "questions": [
    {
      "question": "情境题干（两三句话，含情境和要求）",
      "ref_answer": "参考答案（两三句话，含关键结论）",
      "key_points": ["要点1（短句）", "要点2", "要点3"]
    }
  ]
}
要求：恰好 2 道题；key_points 是判分要点，3 条左右；难度初中水平。"""

_GRADE_SYSTEM = (
    "你是一名苏格拉底式的学科老师，正在批改学生的文字作答。"
    "对照参考答案与要点给学生反馈，规则："
    "1) 顺着学生的思路点评：先说他答对了什么（哪怕只对一部分），再指出缺口；"
    "2) 不要直接否定，用“顺着你的思路，我们看看……”这类引导语；"
    "3) 反馈末尾给一个能推动学生再想一步的追问；"
    "4) 反馈 2-4 句，口语化，全程中文。"
    "只输出 JSON，不要输出任何解释或多余文字。"
)

_GRADE_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "results": [
    {"index": 0, "score": 8, "feedback": "顺着你的思路……（2-4 句，末尾带追问）"}
  ]
}
评分标准（每题 0-10 分）：答出多数要点给 8-10；答出核心但缺细节 5-7；
方向对但结论错或只有零星要点 2-4；答非所问 0-1。"""


def _node_context(tree: dict[str, Any], node_title: str) -> str:
    context = _context_block(tree, node_title)
    if "未在教材结构中找到" in context:
        return f"知识点：{node_title}"
    return context


def generate_typed_quiz(material_id: int, node_title: str) -> tuple[int, list[dict[str, Any]]]:
    """生成 2 道情境题，返回 (typed_attempt_id, 不含答案的题目列表)。"""
    db = SessionLocal()
    try:
        tree = load_tree(db, material_id)
        context = _node_context(tree, node_title)

        params = deepseek_params()
        prompt = (
            f"请围绕知识点「{node_title}」出 2 道情境式文字问答题。\n\n"
            f"{_TYPED_FORMAT}\n\n知识点上下文：\n{context}"
        )
        raw = chat_json(
            prompt,
            system=_TYPED_SYSTEM + (("\n\n" + custom_instructions_snippet()) if custom_instructions_snippet() else ""),
            model=params["model"],
            temperature=params["temperature"],
            max_tokens=params["max_tokens"],
        )

        strict = load_settings().get("json_strictness") == "严格"
        data = safe_loads(raw, strict=strict)
        items = data.get("questions") if isinstance(data, dict) else None
        if not isinstance(items, list) or not items:
            raise ValueError("模型输出缺少 questions 数组")

        questions: list[dict[str, Any]] = []
        for q in items[:2]:
            if not isinstance(q, dict):
                continue
            stem = str(q.get("question") or "").strip()
            ref = str(q.get("ref_answer") or "").strip()
            points = [str(p).strip() for p in (q.get("key_points") or []) if str(p).strip()]
            if stem and ref:
                questions.append(
                    {"question": stem[:1000], "ref_answer": ref[:1500], "key_points": points[:6]}
                )
        if not questions:
            raise ValueError("未能生成有效的情境题")

        attempt = models.TypedAttempt(
            material_id=material_id,
            node_title=node_title,
            questions_json=json.dumps(questions, ensure_ascii=False),
            status="pending",
            total=len(questions),
        )
        db.add(attempt)
        db.commit()
        db.refresh(attempt)

        # 只下发题干与题号，参考答案不下发
        client_questions = [
            {"index": i, "question": q["question"]} for i, q in enumerate(questions)
        ]
        return attempt.id, client_questions
    except DeepSeekError:
        raise
    except (ValueError, KeyError, TypeError) as exc:
        logger.warning("generate_typed_quiz 失败（material %s, node %s）: %s", material_id, node_title, exc)
        raise ValueError(f"情境题生成失败：{exc}") from exc
    finally:
        db.close()


def grade_typed_quiz(
    material_id: int, typed_attempt_id: int, answers: list[str]
) -> dict[str, Any]:
    """AI 判分：按快照比对学生作答，返回逐题反馈与总分。"""
    db = SessionLocal()
    try:
        attempt = db.get(models.TypedAttempt, typed_attempt_id)
        if attempt is None or attempt.material_id != material_id:
            raise ValueError("测评不存在或不属于该教材")
        if attempt.status != "pending":
            raise ValueError("该测评已提交过，请重新生成")

        questions: list[dict[str, Any]] = json.loads(attempt.questions_json)
        if len(answers) != len(questions):
            raise ValueError("答案数量与题目数量不一致")

        # 组装判分请求：把题目、参考答案、学生作答一起给模型
        items: list[dict[str, Any]] = []
        for i, (q, ans) in enumerate(zip(questions, answers)):
            items.append(
                {
                    "index": i,
                    "question": q["question"],
                    "ref_answer": q["ref_answer"],
                    "key_points": q.get("key_points") or [],
                    "student_answer": (ans or "").strip() or "（未作答）",
                }
            )
        cfg = load_settings()
        params = deepseek_params(cfg)
        _ci = custom_instructions_snippet(cfg)
        grade_system = _GRADE_SYSTEM + "\n\n" + persona_snippet(cfg) + (("\n\n" + _ci) if _ci else "")
        prompt = (
            "请批改下面的文字作答，按格式输出 JSON。\n\n"
            f"{_GRADE_FORMAT}\n\n待批改列表：\n{json.dumps(items, ensure_ascii=False)}"
        )
        raw = chat_json(
            prompt,
            system=grade_system,
            max_tokens=2048,
            model=params["model"],
            temperature=params["temperature"],
        )

        data = safe_loads(raw)
        raw_results = data.get("results") if isinstance(data, dict) else None
        if not isinstance(raw_results, list):
            raise ValueError("模型输出缺少 results 数组")

        by_index: dict[int, dict[str, Any]] = {}
        for r in raw_results:
            if isinstance(r, dict) and isinstance(r.get("index"), int):
                by_index[r["index"]] = r

        results: list[dict[str, Any]] = []
        total_score = 0
        for i, q in enumerate(questions):
            r = by_index.get(i, {})
            score = max(0, min(10, int(r.get("score") or 0)))
            feedback = str(r.get("feedback") or "").strip() or "（暂无反馈）"
            total_score += score
            results.append(
                {
                    "index": i,
                    "question": q["question"],
                    "student_answer": (answers[i] or "").strip(),
                    "ref_answer": q["ref_answer"],
                    "key_points": q.get("key_points") or [],
                    "score": score,
                    "feedback": feedback,
                }
            )

        attempt.status = "graded"
        attempt.score = total_score
        attempt.answers_json = json.dumps(answers, ensure_ascii=False)
        db.commit()

        # 数据回写（fail-soft）：打字答题按每题满分的六成折算掌握度增减
        try:
            material = db.get(models.Material, material_id)
            if material is not None:
                from datetime import datetime, timezone

                from .obsidian import update_node_file

                max_total = len(questions) * 10
                delta = round((total_score / max_total) * 20 - 10)  # 满分 +10，零分 -10
                today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
                update_node_file(
                    material.original_name,
                    attempt.node_title,
                    mastery_delta=delta,
                    log_entry=f"{today} 文字测评：{total_score}/{max_total} 分",
                )
        except Exception:  # noqa: BLE001
            logger.warning("文字测评回写失败（material %s）", material_id, exc_info=True)

        return {
            "attempt_id": typed_attempt_id,
            "score": total_score,
            "max_score": len(questions) * 10,
            "results": results,
        }
    except DeepSeekError:
        raise
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        logger.warning("grade_typed_quiz 失败（attempt %s）: %s", typed_attempt_id, exc)
        raise ValueError(str(exc)) from exc
    finally:
        db.close()

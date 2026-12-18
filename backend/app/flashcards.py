"""闪卡生成服务。

围绕某个知识点生成 3 张 Q&A 闪卡（一问一答）。
不落库——闪卡是即时产物，前端生成后本地展示并导出 Markdown，
重复点击即重新生成，保持无状态架构。
"""
from __future__ import annotations

import json
import logging
from typing import Any

from .deepseek_client import DeepSeekError, chat_json
from .json_utils import safe_loads
from .settings import custom_instructions_snippet, load_settings
from .tutor import _context_block, load_tree

logger = logging.getLogger(__name__)

_FLASHCARD_SYSTEM = (
    "你是一名学科辅导老师，正在为学生制作复习闪卡。"
    "闪卡要符合这些标准："
    "问题简短明确、能独立回答（不依赖上下文才能读懂）；"
    "答案准确且精炼，一两句话说完，是学生真正需要记住的点；"
    "三张卡覆盖知识点的不同侧面（概念是什么 / 怎么用或怎么算 / 容易错的地方）。"
    "题目涉及数学公式时使用 LaTeX 记号（行内 \\(...\\)，独立 \\[...\\]）。"
    "全程使用中文。只输出 JSON，不要输出任何解释或多余文字。"
)

_FLASHCARD_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "cards": [
    {"question": "问题（一句话）", "answer": "答案（一两句话）"}
  ]
}
要求：恰好 3 张卡，分别覆盖：概念理解、方法应用、易错提醒。"""


def _node_context(tree: dict[str, Any], node_title: str) -> str:
    context = _context_block(tree, node_title)
    if "未在教材结构中找到" in context:
        return f"知识点：{node_title}"
    return context


def generate_flashcards(material_id: int, node_title: str) -> list[dict[str, str]]:
    """生成 3 张闪卡，返回 [{"question", "answer"}]（校验与截断后）。"""
    from .database import SessionLocal

    db = SessionLocal()
    try:
        tree = load_tree(db, material_id)
        context = _node_context(tree, node_title)
    finally:
        db.close()

    prompt = (
        f"请围绕知识点「{node_title}」制作 3 张复习闪卡。\n\n"
        f"{_FLASHCARD_FORMAT}\n\n知识点上下文：\n{context}"
    )
    _ci = custom_instructions_snippet()
    raw = chat_json(prompt, system=_FLASHCARD_SYSTEM + (("\n\n" + _ci) if _ci else ""))


    strict = load_settings().get("json_strictness") == "严格"
    data = safe_loads(raw, strict=strict)
    cards_raw = data.get("cards") if isinstance(data, dict) else None
    if not isinstance(cards_raw, list):
        raise ValueError("模型输出缺少 cards 数组")

    cards: list[dict[str, str]] = []
    for c in cards_raw[:3]:
        if not isinstance(c, dict):
            continue
        q = str(c.get("question") or "").strip()
        a = str(c.get("answer") or "").strip()
        if q and a:
            cards.append({"question": q[:300], "answer": a[:600]})
    if not cards:
        raise ValueError("未能生成有效闪卡")
    return cards


def export_flashcards_md(node_title: str, material_name: str, cards: list[dict[str, str]]) -> str:
    """把闪卡导出为 Obsidian 风格的 Markdown 文本。"""
    lines: list[str] = [
        f"# 闪卡：{node_title}",
        "",
        f"> 来源：{material_name} · 由 AI 学习系统生成",
        "",
    ]
    for i, c in enumerate(cards, 1):
        lines.append(f"## 卡片 {i}")
        lines.append("")
        lines.append(f"**问：** {c['question']}")
        lines.append("")
        lines.append(f"**答：** {c['answer']}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"

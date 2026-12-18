"""全局问答：不绑定具体教材的 AI 对话。

上下文策略：全部教材的知识树大纲（章级标题+数量）+ 每本教材的
display_name，让 AI 知道"用户有什么"，可以引导到具体教材；
再带上错题数量统计。多轮流由前端携带。
"""
from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy import func, select

from . import models
from .database import SessionLocal
from .deepseek_client import DeepSeekError, chat
from .settings import deepseek_params, load_settings, persona_snippet, custom_instructions_snippet

logger = logging.getLogger(__name__)

_GLOBAL_SYSTEM = (
    "你是学生的 AI 学习助手，正与学生进行跨教材的全局对话。"
    "你会看到学生全部教材的大纲与错题统计——回答时优先结合这些内容，"
    "如果问题正好属于某本教材的某个章节，明确点出（如“这在《…》第十三章”），"
    "并建议他去该知识点获得详细讲解。"
    "回答不超过 150 字，短句，关键词加粗，结尾给一个引导性的下一步建议。"
    "全程中文。"
)
# 回答模式片段（自学/辅导）——拼进 system
_SELF_SYSTEM_SNIPPET = (
    "\n\n当前为【自学模式】：直接、完整、清晰地回答，不反问卡流程；"
    "结构：结论先行 → 直观例子 → 步骤（≤5 条）→ 易错点/口诀，结尾给自测建议。"
)

_TUTOR_SYSTEM_SNIPPET = (
    "\n\n当前为【辅导模式】：每次只讲一小步（≤150 字），结尾必须提一个启发性问题。"
)





def _outline(db) -> str:
    """全部教材的大纲概览（章级 + 错题统计）。"""
    materials = db.scalars(select(models.Material)).all()
    if not materials:
        return "（学生还没有上传任何教材）"
    lines: list[str] = []
    for m in materials:
        name = m.display_name or m.original_name
        if not m.knowledge_tree:
            lines.append(f"- 《{name}》：尚未解析")
            continue
        try:
            tree = json.loads(m.knowledge_tree)
        except (json.JSONDecodeError, TypeError):
            continue
        chapters = [c.get("title", "") for c in tree.get("children") or []]
        lines.append(f"- 《{name}》共{len(chapters)}章：" + "、".join(chapters[:10]))
    # 错题统计
    try:
        cnt = db.scalar(select(func.count()).select_from(models.WrongQuestion))
        if cnt:
            lines.append(f"（错题本共 {cnt} 道待复习）")
    except Exception:  # noqa: BLE001
        pass
    return "\n".join(lines)


def global_chat(history: list[dict[str, str]], new_message: str, study_mode: str = "self") -> str:
    """一次全局问答，返回回答文本。"""
    db = SessionLocal()
    try:
        outline = _outline(db)
    finally:
        db.close()

    cfg = load_settings()
    params = deepseek_params(cfg)
    mode_snippet = _TUTOR_SYSTEM_SNIPPET if study_mode == "tutor" else _SELF_SYSTEM_SNIPPET
    system = (
        _GLOBAL_SYSTEM
        + mode_snippet
        + "\n\n" + persona_snippet(cfg)
        + "\n\n学生教材大纲：\n" + outline
        + (("\n\n" + custom_instructions_snippet(cfg)) if custom_instructions_snippet(cfg) else "")
    )
    messages: list[dict[str, str]] = list(history)
    messages.append({"role": "user", "content": new_message})
    return chat(
        messages,
        system=system,
        model=params["model"],
        temperature=params["temperature"],
        max_tokens=params["max_tokens"],
    )

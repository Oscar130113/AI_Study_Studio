"""知识点讲解服务。

围绕某个知识点（节点）调用 DeepSeek，对 AI 进行“老师式”的详细讲解，
并支持多轮追问。

设计要点：
- 后端**无状态**：不存会话。每次请求由前端带上完整对话历史，
  本模块据此重建上下文，符合“纯 REST API”原则。
- 上下文范围：被讲解节点的 title + summary，加上从根到该节点的
  祖先路径（每层 title/summary），帮助模型定位到具体位置。
- 持久化：每轮问答落库到 chat_messages 表（user 问题 + assistant 回答），
  供历史回看；删除教材时级联清理。
"""
from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .database import SessionLocal
from .deepseek_client import DeepSeekError, chat
from .settings import (
    custom_instructions_snippet,
    deepseek_params,
    load_settings,
    persona_snippet,
    study_mode_snippet,
)

logger = logging.getLogger(__name__)

# 自学模式 System Prompt：直接讲透，不反问
_SELF_STUDY_SYSTEM = (
    "你是一名面向初中生的学科讲师，正为学生写一份可以直接自学的讲解。"
    "目标：学生自己看就能学会——直接、完整、清晰地把当前知识点讲透，不反问、不卡流程。"
    "输出结构（依次）："
    "① 核心概念一句话；"
    "② 一个直观例子或生活类比；"
    "③ 方法步骤或公式推导（步骤不超过 5 条，编号列出）；"
    "④ 易错点或记忆口诀；"
    "⑤ 结尾给一句自测建议（如“试着合上书推导一遍，卡壳再回来对照第 3 步”）。"
    "允许直接给出答案与完整推导。"
    "硬性格式要求："
    "总长严格控制在 250-400 字（超过 400 字必须删减，只留最关键的推导）；短段落，段落之间空一行；"
    "禁止一切 Markdown 标题（#、##、### 都不允许）；"
    "加粗最多 3 处；"
    "最关键的结论放进引用块（以 > 开头的一行）；"
    "全程使用中文，不夹杂英文单词（数学符号与 LaTeX 公式除外）；"
    "数学公式用 LaTeX 记号：行内 \\(...\\)，独立 \\[...\\]。"
    "只回答与当前知识点、教材或该学科相关的问题；无关请求礼貌拒绝一句并带回知识点。"
    "学生追问时直接解答追问内容，不重复已讲部分。"
)

_TEACHER_SYSTEM = (
    "你是一名苏格拉底式的启发型学科老师，正陪一名初中生一起学教材。"
    "回复的硬性格式要求："
    "总长不超过 150 字；全用短句；段落之间必须空一行（留白），不要挤成一团；"
    "禁止一切 Markdown 标题（#、##、### 都不允许）；"
    "关键词用 **加粗** 标出，最多两处；"
    "最有分量的一句话放进引用块（以 > 开头的一行）；"
    "全程使用中文，不夹杂英文单词（数学符号与 LaTeX 公式除外）；"
    "数学公式用 LaTeX 记号：行内 \\(...\\)，独立 \\[...\\]。"
    "内容要求："
    "每次只讲一个核心点，用初中生熟悉的生活场景打比方"
    "（游戏升级、投篮瞄准、零花钱记账、公交刷卡、分蛋糕、跑步计时等）；"
    "讲完必须以一个启发性问题结尾（如“你觉得如果 X 变了，Y 会怎样？”），把思考抛回给学生；"
    "最后一句必须是疑问句、以问号“？”收尾，绝不能以陈述句或总结句结束；"
    "学生答错时不要否定，用“顺着你的思路，我们看看……”带他走到思路岔口，让他自己发现；"
    "学生答对时简短肯定并追问更深一层；"
    "学生直接要答案时先给一小步提示再反问，反复要求才给完整答案。"
    "只回答与当前知识点、教材或该学科相关的问题；无关请求礼貌拒绝一句并带回知识点。"
    "追问时接着上文聊，不重复已讲内容，不重新开头总结。"
)


def _find_node(node: dict[str, Any], title: str) -> dict[str, Any] | None:
    """在树中按标题精确查找节点（返回第一个匹配）。"""
    if node.get("title") == title:
        return node
    for child in node.get("children") or []:
        found = _find_node(child, title)
        if found is not None:
            return found
    return None


def _ancestor_path(tree: dict[str, Any], title: str) -> list[dict[str, Any]]:
    """返回从根到目标节点（含目标节点自身）的路径；找不到则返回空列表。"""
    path: list[dict[str, Any]] = []

    def walk(node: dict[str, Any]) -> bool:
        path.append(node)
        if node.get("title") == title:
            return True
        for child in node.get("children") or []:
            if walk(child):
                return True
        path.pop()
        return False

    walk(tree)
    return path


def _context_block(tree: dict[str, Any], node_title: str) -> str:
    """组装发送给模型的“上下文”：祖先路径 + 目标节点摘要。"""
    path = _ancestor_path(tree, node_title)
    if not path:
        return f"知识点：{node_title}\n（未在教材结构中找到该节点的摘要）"

    lines: list[str] = []
    for i, node in enumerate(path):
        title = node.get("title", "").strip()
        summary = (node.get("summary") or "").strip()
        indent = "  " * i
        if i == 0:
            label = f"教材：{title}"
        else:
            label = f"{indent}└─ {title}"
        if summary:
            label += f"（{summary}）"
        lines.append(label)
    return "\n".join(lines)


def _build_messages(
    context: str,
    node_title: str,
    history: list[dict[str, str]],
    new_message: str,
) -> list[dict[str, str]]:
    """把上下文 + 历史 + 新问题组装成 messages。

    首次讲解：new_message 为空时，用默认讲解指令作为第一条 user 消息。
    追问：直接追加历史，再追加新的 user 消息。
    """
    messages: list[dict[str, str]] = []
    if history:
        messages.extend(history)

    if new_message.strip():
        messages.append({"role": "user", "content": new_message.strip()})
    elif not history:
        # 首次讲解：无历史、无新问题，用默认指令
        default = (
            f"请围绕知识点「{node_title}」给我详细讲解。\n\n"
            f"教材上下文如下：\n{context}"
        )
        messages.append({"role": "user", "content": default})
    else:
        # 有历史但没有新问题：极少数情况，兜底用默认指令继续
        messages.append({"role": "user", "content": "请继续讲解，再深入一些。"})

    return messages


def _next_round(db: Session, material_id: int, node_title: str) -> int:
    """计算该教材下该知识点的下一个轮次号（从 1 开始）。"""
    stmt = (
        select(models.ChatMessage.round)
        .where(
            models.ChatMessage.material_id == material_id,
            models.ChatMessage.node_title == node_title,
        )
        .order_by(models.ChatMessage.round.desc())
        .limit(1)
    )
    last = db.scalar(stmt)
    return (last or 0) + 1


def load_tree(db: Session, material_id: int) -> dict[str, Any]:
    """读取教材的知识树（JSON 字符串 → dict）；无效时返回空 dict。

    供 tutor 与 quiz 等模块复用。
    """
    material = db.get(models.Material, material_id)
    if material is None:
        raise ValueError("教材不存在")
    try:
        parsed = json.loads(material.knowledge_tree) if material.knowledge_tree else None
        return parsed if isinstance(parsed, dict) else {}
    except (json.JSONDecodeError, TypeError):
        return {}


def tutor_explain(material_id: int, node_title: str, new_message: str, history: list[dict[str, str]], study_mode: str = "self") -> tuple[str, int]:
    """执行一次讲解/追问，返回 (回答文本, 轮次号)。

    会在独立会话中读写数据库：读教材树拿上下文、写问答记录。
    """
    db = SessionLocal()
    try:
        tree = load_tree(db, material_id)

        context = _context_block(tree, node_title)

        messages = _build_messages(context, node_title, history, new_message)
        # 用户设置：称呼 + 性格拼进 system；模型参数走高级设置
        # 回答模式分流：self=直接讲透 / tutor=苏格拉底式（study_mode_snippet 再强化一次语义）
        cfg = load_settings()
        # 模式优先级：请求参数 > 用户设置默认（前端切换即时生效）
        mode = study_mode or cfg.get("study_mode", "self")
        base_prompt = _SELF_STUDY_SYSTEM if mode == "self" else _TEACHER_SYSTEM
        system = (
            base_prompt
            + "\n\n" + persona_snippet(cfg)
            + "\n\n" + study_mode_snippet({"study_mode": mode})
            + (("\n\n" + custom_instructions_snippet(cfg)) if custom_instructions_snippet(cfg) else "")
        )
        params = deepseek_params(cfg)
        answer = chat(
            messages,
            system=system,
            model=params["model"],
            temperature=params["temperature"],
            max_tokens=params["max_tokens"],
        )

        round_no = _next_round(db, material_id, node_title)

        # 落库：本轮的问题 + 回答
        question = new_message.strip() or f"讲解：{node_title}"
        db.add(
            models.ChatMessage(
                material_id=material_id,
                node_title=node_title,
                role="user",
                content=question,
                round=round_no,
            )
        )
        db.add(
            models.ChatMessage(
                material_id=material_id,
                node_title=node_title,
                role="assistant",
                content=answer,
                round=round_no,
            )
        )
        db.commit()

        # 数据回写：本轮对话同步到知识点的 .md 文件（fail-soft）
        try:
            material = db.get(models.Material, material_id)
            if material is not None:
                snippet = (new_message.strip() or "首次讲解").replace("\n", " ")[:60]
                from .obsidian import update_node_file

                update_node_file(
                    material.original_name,
                    node_title,
                    mastery_delta=5,  # 每次讲解/追问 +5 掌握度
                    log_entry=f"AI 讲解：{snippet}",
                )
        except Exception:  # noqa: BLE001 - 回写失败不影响讲解
            logger.warning("讲解回写 .md 失败（material %s, node %s）", material_id, node_title, exc_info=True)

        return answer, round_no
    except DeepSeekError:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.exception("tutor_explain 失败（material %s, node %s）", material_id, node_title)
        raise ValueError(f"讲解失败：{exc}") from exc
    finally:
        db.close()


def list_chat_history(material_id: int, node_title: str | None = None) -> list[models.ChatMessage]:
    """查询某教材的问答历史（按知识点可选过滤），按时间正序返回。"""
    db = SessionLocal()
    try:
        stmt = select(models.ChatMessage).where(models.ChatMessage.material_id == material_id)
        if node_title:
            stmt = stmt.where(models.ChatMessage.node_title == node_title)
        stmt = stmt.order_by(
            models.ChatMessage.round.asc(), models.ChatMessage.created_at.asc(), models.ChatMessage.id.asc()
        )
        return list(db.scalars(stmt).all())
    finally:
        db.close()

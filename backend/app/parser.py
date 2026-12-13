"""教材解析服务。

把上传的教材交给 DeepSeek 提取“章节 / 知识点”，
整理成 JSON 树并写回数据库。前端拿到树后自行渲染（后端不关心展示）。

文本提取按格式分派给 extractors.py（txt/md/pdf/docx），
本模块只关心“拿到文本 → 调模型 → 写库”。
"""
from __future__ import annotations

import json
import logging

from sqlalchemy.orm import Session

from . import models
from .deepseek_client import DeepSeekError, chat_json
from .extractors import ExtractionError, extract_text

logger = logging.getLogger(__name__)

_SYSTEM_PROMPT = (
    "你是一名教材结构分析助手。请严格根据用户提供的教材文本，"
    "提取章节、小节和其中的知识点，输出层级化 JSON 树。"
    "只输出 JSON，不要输出任何解释、Markdown 代码块或多余文字。"
)

_OUTPUT_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "title": "教材标题（可简写）",
  "summary": "教材整体简介，一两句话",
  "children": [
    {
      "title": "第1章 章节标题",
      "summary": "本章内容概述，一两句话",
      "children": [
        {"title": "1.1 小节标题", "summary": "本小节概述", "children": [
          {"title": "知识点：xxx", "summary": "该知识点的要点说明，2-4 句"}
        ]}
      ]
    }
  ]
}
要求：
1. 树形结构用 title 和 children 表示；叶子节点（知识点）可以没有 children。
2. 每个节点都要有 summary 字段，用 1-4 句中文概括该节点的核心内容。
3. 忠实原文，不要编造原文没有的章节或知识点。
4. 章节用“第N章”“N.M”等原文已有的编号；没有编号则按原文顺序归纳。
5. 若原文结构不清晰，就按段落大意归纳出章节层级。
6. children 必须是数组；没有子级时省略该字段即可。"""


def _parse_response(content: str) -> dict:
    """把模型返回的 JSON 字符串解析为 dict，并对结构做兜底。"""
    data = json.loads(content)
    if not isinstance(data, dict):
        raise ValueError("模型输出不是 JSON 对象")
    # 允许模型直接用 {"title":..., "children":[...]} 或包了一层
    tree = data.get("tree", data)
    if not isinstance(tree, dict):
        raise ValueError("模型输出缺少树形结构")
    return tree


def parse_material(material_id: int) -> None:
    """解析一份教材，把结果写回该 Material 记录。

    设计为可在后台线程/任务中调用；内部自行打开数据库会话，
    避免与请求线程共享 Session。所有异常都会落到 parse_error 字段。
    """
    from .database import SessionLocal

    db = SessionLocal()
    try:
        material = db.get(models.Material, material_id)
        if material is None:
            logger.warning("parse_material: material %s 不存在", material_id)
            return

        material.parse_status = models.PARSE_PROCESSING
        material.parse_error = ""
        db.commit()

        text = extract_text(material)
        prompt = (
            "请分析下面的教材文本，提取章节和知识点，"
            f"按指定格式输出 JSON 树。\n\n{_OUTPUT_FORMAT}\n\n教材文本：\n{text}"
        )
        content = chat_json(prompt, system=_SYSTEM_PROMPT)
        tree = _parse_response(content)

        # 把树序列化回数据库（原始 JSON 字符串）
        material.knowledge_tree = json.dumps(tree, ensure_ascii=False)
        material.parse_status = models.PARSE_DONE
        db.commit()

        # 解析成功后再生成 Obsidian 文件库（不写库，失败也不影响解析状态）
        try:
            from .obsidian import generate_vault

            vault_dir = generate_vault(tree, material.original_name)
            logger.info("已生成 Obsidian 文件库: %s", vault_dir)
        except Exception:  # noqa: BLE001 - 文件库生成失败仅记录，不反向标记解析失败
            logger.exception("生成 Obsidian 文件库失败（material %s）", material_id)
    except DeepSeekError as exc:
        logger.warning("parse_material %s 失败: %s", material_id, exc)
        _mark_failed(db, material_id, str(exc))
    except ExtractionError as exc:
        # 文本提取失败（扫描件/加密/损坏等）：预期错误，不刷堆栈
        logger.warning("parse_material %s 文本提取失败: %s", material_id, exc)
        _mark_failed(db, material_id, str(exc))
    except Exception as exc:  # noqa: BLE001 - 兜底，任何失败都记录
        logger.exception("parse_material %s 异常", material_id)
        _mark_failed(db, material_id, f"解析失败：{exc}")
    finally:
        db.close()


def _mark_failed(db: Session, material_id: int, message: str) -> None:
    material = db.get(models.Material, material_id)
    if material is not None:
        material.parse_status = models.PARSE_FAILED
        material.parse_error = message
        db.commit()

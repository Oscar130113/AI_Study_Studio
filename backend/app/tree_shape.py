"""知识树形态治理：降维到 3 层 + 根级超限归组。

解析产物可能深达 5 层、根级散落大量平级节点，导致侧边栏/导图
不可用。本模块提供：

1. flatten_to_3_levels：把任意层级的树裁剪/合并为 3 层
   （知识体系 -> 章 -> 节/知识点）。第 4 层及以下的内容上提：
   深层子孙标题拼接进第 3 层的摘要，不再单独成节点。
2. group_root_children：根级直接子节点超过上限（默认 15）时，
   按编号/顺序切分成多个"部分"容器归组。

纯函数实现，解析管线（parser.py）与离线脚本共用。
"""
from __future__ import annotations

import re
from typing import Any

# 根级直接子节点上限（一般教材不超过 15 章）
MAX_ROOT_CHILDREN = 15
# 树的最大层级数
MAX_LEVELS = 3

_PART_HEADER_RE = re.compile(r"^(第\s*[0-9一二三四五六七八九十百]+\s*(?:部分|篇)|Part\s*\d+)", re.I)


def _mk(title: str, summary: str = "", children: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    node: dict[str, Any] = {"title": title.strip()[:120], "summary": (summary or "").strip()[:500]}
    if children:
        node["children"] = children
    return node


def _collect_leaf_texts(node: dict[str, Any], acc: list[str]) -> None:
    """收集节点下所有后代标题（用于并入摘要）。"""
    for c in node.get("children") or []:
        acc.append(c.get("title") or "")
        _collect_leaf_texts(c, acc)


def _lift(node: dict[str, Any]) -> dict[str, Any]:
    """把节点压成叶子：后代标题并入摘要。"""
    parts: list[str] = []
    _collect_leaf_texts(node, parts)
    summary = node.get("summary") or ""
    if parts:
        extra = "；".join(p for p in parts if p)[:300]
        summary = f"{summary}（含：{extra}）" if summary else f"涵盖：{extra}"
    return _mk((node.get("title") or "").strip() or "补充知识点", summary)


def flatten_to_3_levels(root: dict[str, Any]) -> dict[str, Any]:
    """把树裁剪为 3 层：根 -> 章 -> 节/知识点。

    - 第 1、2、3 层节点保留，其下子孙全部上提合并为摘要；
    - 第 3 层无子级的保持叶子；有子级的把子孙并入摘要后变叶子。
    """
    new_root = _mk(root.get("title") or "知识体系", root.get("summary") or "")

    for chapter in root.get("children") or []:
        new_ch = _mk(chapter.get("title") or "未命名章节", chapter.get("summary") or "")
        for section in chapter.get("children") or []:
            # 第 3 层：有孩子的压平为叶子（内容并入摘要）
            new_ch.setdefault("children", []).append(_lift(section))
        new_root.setdefault("children", []).append(new_ch)

    # 第 1 层直接就是内容的情况（根下无中间层）已在遍历中处理：
    # 若根只有一层子节点且它们是叶子，也保持。
    return new_root


def group_root_children(root: dict[str, Any], max_children: int = MAX_ROOT_CHILDREN) -> dict[str, Any]:
    """根级直接子节点超限时，按顺序切分成"部分"容器归组。

    例如 100 个平级章 → 每 12 个一组挂到"第一部分…"容器下，
    保证根级 ≤ 15 个直接子节点。
    """
    children = root.get("children") or []
    if len(children) <= max_children:
        return root

    # 每组容量：向上取整保证组数 ≤ max_children
    group_size = -(-len(children) // max_children)
    grouped: list[dict[str, Any]] = []
    for i in range(0, len(children), group_size):
        batch = children[i : i + group_size]
        container = _mk(
            f"第{_cn_ordinal(len(grouped) + 1)}部分",
            f"包含{len(batch)}个章节（第{i + 1}~{i + len(batch)}项）",
        )
        container["children"] = batch
        grouped.append(container)

    root["children"] = grouped
    return root


def _cn_ordinal(n: int) -> str:
    """1→一 2→二 10→十 12→十二。"""
    cn = "零一二三四五六七八九"
    if n <= 10:
        return "十" if n == 10 else cn[n]
    if n < 20:
        return f"十{cn[n - 10]}" if n > 10 else "十"
    tens, ones = divmod(n, 10)
    s = f"{cn[tens]}十"
    if ones:
        s += cn[ones]
    return s


def apply_shape_rules(root: dict[str, Any]) -> dict[str, Any]:
    """解析管线的统一出口：先降维、再归组。"""
    flat = flatten_to_3_levels(root)
    return group_root_children(flat)

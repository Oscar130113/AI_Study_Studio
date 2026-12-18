"""节点 → PDF 页码映射。

解析完成后，把树中每个节点标题在 PDF 逐页文本里定位，
将起始页码（1-based）写入节点的 page 字段，供前端 PDF 伴读跳转。

定位策略（按优先级）：
1. 全等匹配：页文本包含节点标题（归一化空白后）；
2. 编号+关键词匹配：如"13.1 三角形的概念"→ 页里同时含"13.1"与标题
   前 6 个字的连续片段；
3. 从上一个命中页开始向后找（章节顺序单调不回退），加速且防误命中
   目录页之后的重复。
"""
from __future__ import annotations

import logging
import re
from typing import Any

logger = logging.getLogger(__name__)


def _normalize(s: str) -> str:
    """归一化：去空白差异 + 全角数字转半角。"""
    s = s.replace("（", "(").replace("）", ")")
    s = re.sub(r"[０-９]", lambda m: chr(ord(m.group(0)) - 0xFEE0), s)
    return re.sub(r"\s+", "", s)


def _title_hints(title: str) -> list[str]:
    """为一个标题生成一组用于匹配的线索串（长→短）。"""
    t = _normalize(title)
    t = re.sub(r"^(第[0-9一二三四五六七八九十百]+[章节讲单元篇]|知识点[::])", "", t)
    # 编号部分（如 13.1）单独作为线索
    hints: list[str] = []
    m = re.match(r"^(\d+(?:\.\d+)+)", t)
    if m:
        hints.append(m.group(1))
    core = re.sub(r"^\d+(?:\.\d+)+[.、:：]?", "", t)
    if len(core) >= 4:
        hints.append(core)
        hints.append(core[:6])
    if t:
        hints.append(t[:12])
    # 去重保序
    seen: set[str] = set()
    uniq = []
    for h in hints:
        if h and h not in seen:
            seen.add(h)
            uniq.append(h)
    return uniq


def _find_page(title: str, pages: list[str], start: int) -> int | None:
    """在 pages[start:] 里定位标题；返回 1-based 页码，找不到 None。"""
    hints = _title_hints(title)
    if not hints:
        return None
    for hint in hints:
        for i in range(start, len(pages)):
            if hint in _normalize(pages[i]):
                return i + 1
    return None


def _find_by_summary(summary: str, pages: list[str], start: int) -> int | None:
    """摘要兜底匹配：取摘要中较长的一段（≥10 字）在页文本里找。"""
    if not summary:
        return None
    norm = _normalize(summary)
    # 按标点切成短句，挑最长的一句做探针
    parts = [p for p in re.split(r"[。；！？,，、]", norm) if len(p) >= 10]
    if not parts:
        return None
    probe = max(parts, key=len)[:20]
    for i in range(start, len(pages)):
        if probe in _normalize(pages[i]):
            return i + 1
    return None


def annotate_page_numbers(root: dict[str, Any], pages: list[str], force: bool = False) -> int:
    """遍历树，为每个节点标注 page 字段（1-based）。返回命中数。

    定位优先级：
    1. 标题线索匹配（编号/核心词/前缀）；
    2. 摘要探针匹配（标题匹配不到时）；
    3. 父章节回退（仍无 → 继承父节点 page）；
    4. 邻近节点回退（同层前一节点 page）。

    已有 page 的节点跳过（幂等）。pages 为空（非 PDF）时原样返回。
    """
    if not pages:
        return 0
    hit = 0
    inherited = 0

    def locate(node: dict[str, Any], search_from: int) -> int | None:
        title = (node.get("title") or "").strip()
        if title:
            page = _find_page(title, pages, search_from)
            if page is not None:
                return page
        return _find_by_summary((node.get("summary") or "").strip(), pages, search_from)

    def walk(node: dict[str, Any], search_from: int, parent_page: int | None) -> int:
        nonlocal hit, inherited
        cursor = search_from
        if force:
            node["page"] = None
        if node.get("page") is None:
            page = locate(node, search_from)
            if page is not None:
                node["page"] = page
                hit += 1
                cursor = page - 1 if page - 1 > search_from else search_from
            elif parent_page is not None:
                # 回退 3：继承父章节页码（知识点通常在同一节内）
                node["page"] = parent_page
                inherited += 1
        else:
            # 已有页码（AI 输出）：推进 cursor，保证子节点从该页之后搜索
            cursor = max(cursor, int(node["page"]) - 1)
        # 子节点：父页码 = 本节点页码（若已有）
        child_parent = node.get("page") or parent_page
        prev_child_page: int | None = None
        for child in node.get("children") or []:
            cursor = walk(child, cursor, child_parent)
            # 回退 4：同层前一节点页码
            if child.get("page") is None and prev_child_page is not None:
                child["page"] = prev_child_page
                inherited += 1
            prev_child_page = child.get("page") or prev_child_page
        return cursor

    walk(root, 0, None)
    if inherited:
        logger.info("页码回退填充 %d 个节点（父章节/邻近节点）", inherited)
    return hit + inherited

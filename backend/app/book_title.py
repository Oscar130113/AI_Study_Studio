"""从知识树提炼教材真实书名。

树的根 title 在形态治理后固定为"知识体系"，原始书名信息通常在
根 summary（《...》的章节结构）或第一层章节标题里。本模块用
规则提炼，不额外调模型——解析路径已足够长。

策略：
1. 根 summary 里《书名》优先；
2. 章节/小节标题里的学科+学段关键词拼接（如"第十三章"+"三角形"）；
3. 都没有 → 回落 original_name 去掉扩展名。
"""
from __future__ import annotations

import re
from typing import Any

_SUBJECTS = ["数学", "语文", "英语", "物理", "化学", "生物", "历史", "地理", "政治", "科学"]
_GRADES = [
    "七年级上册", "七年级下册", "八年级上册", "八年级下册", "九年级上册", "九年级下册",
    "一年级上册", "一年级下册", "二年级上册", "二年级下册", "三年级上册", "三年级下册",
    "四年级上册", "四年级下册", "五年级上册", "五年级下册", "六年级上册", "六年级下册",
    "高一上册", "高一下册", "高二上册", "高二下册", "高三上册", "高三下册",
]
_EDITIONS = ["人教版", "北师大版", "苏教版", "沪科版", "浙教版", "冀教版", "外研版", "译林版"]


def derive_display_name(tree: dict[str, Any], fallback: str) -> str:
    """从树中提炼书名；提炼不出回落文件名（去扩展名）。"""
    # 1. 根 summary 里的《...》
    summary = (tree.get("summary") or "").strip()
    m = re.search(r"《([^》]{2,40})》", summary)
    if m:
        return _clean(m.group(1))

    # 2. 学段 + 学科组合（扫描 summary 与前几个章节标题）
    haystack = summary + " " + " ".join(
        (c.get("title") or "") for c in (tree.get("children") or [])[:6]
    )
    grade = next((g for g in _GRADES if g in haystack), None)
    subject = next((s for s in _SUBJECTS if s in haystack), None)
    edition = next((e for e in _EDITIONS if e in haystack), None)
    if grade and subject:
        name = f"{edition}{grade}{subject}" if edition else f"{grade}{subject}"
        return _clean(name)
    if subject:
        return _clean(f"{subject}教材" if not grade else f"{grade}{subject}")

    # 3. 章节主题概括（第一个章标题的核心词）
    first = next((c.get("title") or "" for c in tree.get("children") or []), "")
    if first:
        core = re.sub(r"^(第[0-9一二三四五六七八九十百]+[章节讲单元篇]|知识点[::])\s*", "", first)
        core = re.sub(r"[\d.、\s]+$", "", core).strip()
        if 2 <= len(core) <= 20:
            return _clean(f"{core}讲义")

    # 4. 回落：文件名去扩展名
    return _clean(re.sub(r"\.(pdf|docx?|txt|md)$", "", fallback, flags=re.I))


def _clean(name: str) -> str:
    name = re.sub(r"\s+", " ", name).strip()
    return (name[:60] or "未命名教材")

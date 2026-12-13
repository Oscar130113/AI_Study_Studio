"""知识树全局搜索接口。

GET /api/materials/{id}/search?q=关键词
  → 扁平化匹配结果列表（含章节路径），前端下拉直接跳转。

GET /api/search?q=关键词
  → 跨教材全局搜索。
"""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Material

router = APIRouter(prefix="/api", tags=["search"])


def _iter_nodes(node: dict[str, Any], path: list[str]) -> list[dict[str, Any]]:
    """深度优先展平树：每个节点带上从根到它的路径。"""
    title = (node.get("title") or "").strip()
    results: list[dict[str, Any]] = [
        {
            "title": title,
            "summary": (node.get("summary") or "").strip(),
            "path": [p for p in path if p],  # 不含根
        }
    ]
    child_path = path + [title]
    for child in node.get("children") or []:
        results.extend(_iter_nodes(child, child_path))
    return results


def _search_tree(tree: dict[str, Any], query: str, limit: int = 30) -> list[dict[str, Any]]:
    """在一棵树里按关键词搜节点：标题命中优先，摘要命中次之。"""
    q = query.strip().lower()
    if not q:
        return []
    hits: list[tuple[int, dict[str, Any]]] = []
    for item in _iter_nodes(tree, []):
        title = item["title"]
        tl = title.lower()
        if q in tl:
            score = 0 if tl.startswith(q) else 1
            # 越短越精确
            score += min(len(tl) / 100, 0.5)
            hits.append((score, item))
        elif q in (item["summary"] or "").lower():
            hits.append((2, item))
    hits.sort(key=lambda x: x[0])
    out = [item for _, item in hits[:limit]]
    # 排除根本身（路径为空且标题是根）
    return [r for r in out if r["path"]]


@router.get("/materials/{material_id}/search")
def search_material(
    material_id: int,
    q: str = Query(min_length=1, max_length=100),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """在一份教材的知识树里搜索知识点。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    if not material.knowledge_tree:
        return []
    try:
        tree = json.loads(material.knowledge_tree)
    except (json.JSONDecodeError, TypeError):
        return []
    return _search_tree(tree, q)


@router.get("/search")
def search_all(
    q: str = Query(min_length=1, max_length=100),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """跨全部教材搜索，结果附带教材 id 与名称。"""
    q_clean = q.strip()
    if not q_clean:
        return []
    results: list[dict[str, Any]] = []
    materials = db.scalars(select(Material)).all()
    for m in materials:
        if not m.knowledge_tree:
            continue
        try:
            tree = json.loads(m.knowledge_tree)
        except (json.JSONDecodeError, TypeError):
            continue
        for hit in _search_tree(tree, q_clean, limit=10):
            hit["material_id"] = m.id
            hit["material_name"] = m.original_name
            results.append(hit)
            if len(results) >= 30:
                return results
    return results

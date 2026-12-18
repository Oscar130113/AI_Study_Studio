"""一次性回填：为已有教材的知识树节点补全 page 字段。

用法（在 backend 目录下）：
    .venv/bin/python backfill_pages.py            # 回填所有 PDF 教材
    .venv/bin/python backfill_pages.py --id 3     # 只回填指定教材
    .venv/bin/python backfill_pages.py --dry-run  # 只看效果不写库

策略：标题线索匹配 → 摘要探针 → 父章节回退 → 邻近节点回退（见 page_map.py）。
幂等：已有 page 的节点不覆盖。
"""
from __future__ import annotations

import argparse
import json
import sys

from app.database import SessionLocal
from app.extractors import extract_pdf_pages
from app.models import Material
from app.page_map import annotate_page_numbers, assign_page_ranges


def backfill(material_id: int | None = None, dry_run: bool = False, force: bool = False) -> None:
    db = SessionLocal()
    try:
        stmt = db.query(Material)
        if material_id:
            stmt = stmt.filter(Material.id == material_id)
        materials = stmt.all()

        for m in materials:
            if m.extension != ".pdf" or not m.knowledge_tree:
                continue
            tree = json.loads(m.knowledge_tree)

            before = _count_pages(tree)
            try:
                pages = extract_pdf_pages(m)
            except Exception as exc:  # noqa: BLE001
                print(f"  [{m.id}] 读取 PDF 失败：{exc}")
                continue
            hits = annotate_page_numbers(tree, pages, force=force)
            if force:
                # --force 时重算起止页（覆盖旧 page_end）
                _clear_ranges(tree)
            ranges = assign_page_ranges(tree, len(pages))
            if ranges:
                print(f"      推算 {ranges} 个节点起止页")
            after = _count_pages(tree)

            print(f"[{m.id}] {m.original_name[:28]}: {before} → {after} 个节点有页码（本次处理 {hits}）")
            if not dry_run and (after > before or force):
                m.knowledge_tree = json.dumps(tree, ensure_ascii=False)
                db.commit()
                print(f"      已写库")
    finally:
        db.close()


def _clear_ranges(tree: dict) -> None:
    """清空所有 page_end（--force 重算前）。"""
    def walk(node: dict) -> None:
        node.pop("page_end", None)
        for ch in node.get("children") or []:
            walk(ch)
    walk(tree)


def _count_pages(tree: dict) -> int:
    n = 0

    def walk(node: dict) -> None:
        nonlocal n
        if node.get("page"):
            n += 1
        for ch in node.get("children") or []:
            walk(ch)

    walk(tree)
    return n


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="回填知识树节点页码")
    ap.add_argument("--id", type=int, default=None, help="只处理指定教材 ID")
    ap.add_argument("--dry-run", action="store_true", help="只打印，不写库")
    ap.add_argument("--force", action="store_true", help="重算全部节点（覆盖已有页码）")
    args = ap.parse_args()
    backfill(args.id, args.dry_run, args.force)
    sys.exit(0)

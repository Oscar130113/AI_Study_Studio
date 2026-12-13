"""Obsidian 文件库生成器。

把解析得到的知识点树（JSON）渲染成 Obsidian 可用的 Markdown 文件库：
- 每个节点（章节/小节/知识点）生成一个 .md 文件；
- 文件含 YAML 元数据（掌握度、状态、标题、来源教材等）；
- 用 [[双链]] 关联父节点与子节点；
- 叶子节点（知识点）正文使用 DeepSeek 生成的摘要（summary）。

文件命名与链接基于“路径安全化后的标题”，保证 [[链接]] 可解析。
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .config import VAULT_DIR

# 文件名中不允许的字符（Windows/macOS 与 Obsidian 兼容性）
# 含中英文冒号：避免部分文件系统问题，且 Obsidian 双链对冒号解析不稳定
_INVALID_CHARS = re.compile(r'[\\/:*?"<>|#^\[\]：]')


def sanitize_filename(title: str, max_len: int = 80) -> str:
    """把节点标题转成安全的文件名（去非法字符、压缩空白、截断）。"""
    name = _INVALID_CHARS.sub(" ", title)
    name = re.sub(r"\s+", " ", name).strip(" .")
    if len(name) > max_len:
        name = name[:max_len].rstrip(" .")
    return name or "未命名"


def link_target(title: str) -> str:
    """生成 Obsidian [[双链]] 的目标名（即文件名，不含 .md）。"""
    return sanitize_filename(title)


def _make_slug_for_dir(title: str) -> str:
    """为教材生成目录名：安全名 + 短哈希后缀，避免同名冲突。"""
    base = sanitize_filename(title)
    import hashlib

    digest = hashlib.md5(title.encode("utf-8")).hexdigest()[:6]
    return f"{base}-{digest}"


def _node_body(node: dict[str, Any]) -> str:
    """节点正文：优先用 DeepSeek 生成的 summary，否则给占位提示。"""
    summary = (node.get("summary") or "").strip()
    return summary or "_（暂无正文摘要）_"


def _walk(node: dict[str, Any], vault_root: Path, material_name: str) -> int:
    """递归创建单个节点的 .md 文件，返回创建的节点数。"""
    title = node.get("title", "").strip() or "未命名"
    fname = link_target(title)
    children = node.get("children") or []

    # 相对上级：父链接（parent 由调用方传入，根节点无父）
    parent = node.get("_parent")

    lines: list[str] = []
    lines.append("---")
    lines.append("type: knowledge")
    lines.append(f'title: "{title.replace(chr(34), chr(39))}"')
    lines.append("mastery: 0")       # 掌握度 0-100
    lines.append("status: new")      # new / learning / reviewing / mastered
    lines.append(f"source: {material_name}")
    if children:
        lines.append("children:")
        for c in children:
            lines.append(f'  - "{link_target(c["title"])}"')
    else:
        lines.append("children: []")
    lines.append("---")
    lines.append("")

    # 标题用文件本名（Obsidian 会把首行 H1 当作显示标题）
    lines.append(f"# {title}")
    lines.append("")

    # 正文
    lines.append(_node_body(node))
    lines.append("")

    # 上下级 [[双链]]
    links: list[str] = []
    if parent:
        links.append(f"上级：[[{parent}]]")
    if children:
        links.append("下级：")
        for c in children:
            links.append(f"- [[{link_target(c['title'])}]]")
    if links:
        lines.extend(links)

    (vault_root / f"{fname}.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    # 递归子节点（把当前标题作为父链传入）
    for c in children:
        c["_parent"] = fname
        _walk(c, vault_root, material_name)

    return 1 + sum(1 for _ in _children_iter(children))


def _children_iter(children: list[dict[str, Any]]):
    for c in children:
        yield c
        yield from _children_iter(c.get("children") or [])


def generate_vault(tree: dict[str, Any], material_name: str) -> Path:
    """为一份教材生成 Obsidian 文件库目录，返回该目录路径。

    参数：
        tree: 知识点树根节点（{"title": ..., "children": [...]}）。
        material_name: 来源教材名（写入 YAML source 字段与目录命名）。
    """
    vault_root = VAULT_DIR / _make_slug_for_dir(material_name)
    vault_root.mkdir(parents=True, exist_ok=True)

    # 根节点无父级
    if "_parent" in tree:
        tree.pop("_parent")
    _walk(tree, vault_root, material_name)
    return vault_root


def remove_vault(material_name: str) -> None:
    """删除某教材对应的文件库目录（供删除教材时清理）。"""
    target = VAULT_DIR / _make_slug_for_dir(material_name)
    if target.exists():
        import shutil

        shutil.rmtree(target, ignore_errors=True)


# ---------------------------------------------------------------------------
# 数据回写：把学习行为同步到知识点的 .md 文件
# ---------------------------------------------------------------------------

def status_from_mastery(mastery: int) -> str:
    """按掌握度推导状态（与 YAML status 字段对应）。"""
    if mastery <= 0:
        return "new"
    if mastery < 40:
        return "learning"
    if mastery < 80:
        return "reviewing"
    return "mastered"


def vault_dir_for(material_name: str) -> Path:
    """某教材对应的文件库目录路径（不要求存在）。"""
    return VAULT_DIR / _make_slug_for_dir(material_name)


def _split_frontmatter(text: str) -> tuple[list[str], list[str]]:
    """把文件内容切成 (frontmatter 行列表, 正文行列表)。

    无合法 frontmatter 时返回 ([], 全部行)。
    """
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return [], lines
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            return lines[1:i], lines[i + 1 :]
    return [], lines  # 有 --- 开头但没有闭合，视为损坏


def update_node_file(
    material_name: str,
    node_title: str,
    mastery_delta: int = 0,
    log_entry: str | None = None,
    wrong_entry: str | None = None,
) -> bool:
    """更新一个知识点 .md 文件：调整掌握度、追加学习日志/错题记录。

    - mastery_delta: 掌握度增量（可为负），结果截断在 0-100；
      同时按新掌握度刷新 status。
    - log_entry: 学习日志一行（如「AI 讲解：为什么 0 不是负数」）。
    - wrong_entry: 错题记录一行（如「答错：0 属于哪类？（选 B，正确 C）」）。

    返回是否真的写入了文件；文件库缺失/节点不存在时返回 False（fail-soft，
    由调用方决定是否记录日志，不影响主流程）。
    """
    vault_root = vault_dir_for(material_name)
    path = vault_root / f"{link_target(node_title)}.md"
    if not path.is_file():
        return False

    try:
        text = path.read_text(encoding="utf-8")
        fm_lines, body_lines = _split_frontmatter(text)
        if not fm_lines:
            return False  # frontmatter 损坏，不冒险改写

        # ---- 更新 YAML 中的 mastery / status（保持原字段顺序） ----
        mastery = 0
        for line in fm_lines:
            if line.strip().startswith("mastery:"):
                mastery = _parse_int_after(line, 0)
                break

        new_mastery = max(0, min(100, mastery + mastery_delta))
        new_status = status_from_mastery(new_mastery)
        out_fm: list[str] = []
        seen_mastery = False
        seen_status = False
        for line in fm_lines:
            stripped = line.strip()
            if stripped.startswith("mastery:"):
                if not seen_mastery:
                    out_fm.append(f"mastery: {new_mastery}")
                    seen_mastery = True
                # 重复的 mastery 行直接丢弃
            elif stripped.startswith("status:"):
                if not seen_status:
                    out_fm.append(f"status: {new_status}")
                    seen_status = True
            else:
                out_fm.append(line)
        if not seen_mastery:
            out_fm.append(f"mastery: {new_mastery}")
        if not seen_status:
            out_fm.append(f"status: {new_status}")

        # ---- 正文末尾追加日志/错题（固定小节，已有则并入） ----
        # 去掉正文开头连续空行，避免多次回写后空行累积
        while body_lines and not body_lines[0].strip():
            body_lines.pop(0)
        body = "\n".join(body_lines).rstrip()
        log_entry = (log_entry or "").strip()
        wrong_entry = (wrong_entry or "").strip()

        import re as _re

        def _append_section(body: str, heading: str, entry: str) -> str:
            """把 entry 追加到 body 的 heading 小节末尾；无该小节则新建。"""
            if not entry:
                return body
            pattern = _re.compile(
                rf"^(## {heading}\s*\n)((?:- .*\n?)*)", _re.MULTILINE
            )
            m = pattern.search(body)
            if m:
                existing = m.group(2)
                items = [l for l in existing.splitlines() if l.strip()]
                items.append(f"- {entry}")
                replaced = f"## {heading}\n" + "\n".join(items) + "\n"
                return body[: m.start()] + replaced + body[m.end() :]
            sep = "\n\n" if body else ""
            return f"{body}{sep}## {heading}\n- {entry}\n"

        if log_entry:
            body = _append_section(body, "学习日志", log_entry)
        if wrong_entry:
            body = _append_section(body, "错题记录", wrong_entry)

        new_text = "---\n" + "\n".join(out_fm) + "\n---\n\n" + body.rstrip() + "\n"
        path.write_text(new_text, encoding="utf-8")
        return True
    except OSError:
        return False


def _parse_int_after(line: str, default: int) -> int:
    """取 'mastery: 42' 冒号后的整数；非法返回 default。"""
    _, _, value = line.partition(":")
    try:
        return int(value.strip())
    except ValueError:
        return default

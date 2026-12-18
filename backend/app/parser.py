"""教材解析服务：分块解析（Chunking）策略。

长教材（>2 万字）一次性发给 DeepSeek 会导致输出截断（max_tokens 上限）
或请求超限。本模块的策略：

1. 按章节编号正则把全文切成块（第N章 / N.M 标题行为切分点），
   单块仍过长时按段落硬切；
2. 每块独立调用 DeepSeek 提取局部知识树（输出小，不截断）；
3. 代码层把各块局部树合并为一棵完整树；没有明确章节归属的
   零散块挂到根节点下。

短文本（≤2 万字）走单次请求的老路径，不浪费调用。
"""
from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

from sqlalchemy.orm import Session

from . import models
from .deepseek_client import DeepSeekError, chat_json
from .json_utils import safe_loads
from .extractors import ExtractionError, extract_text

logger = logging.getLogger(__name__)

# 超过该长度的文本走分块解析
_CHUNK_THRESHOLD = 20_000
# 单块送模型的最大字符数（输入侧）
_CHUNK_SIZE = 12_000
# 合并时允许的最大树深度（防御模型输出异常嵌套）
_MAX_DEPTH = 6

_SYSTEM_PROMPT = (
    "你是一名教材结构分析助手。请严格根据用户提供的教材文本，"
    "提取章节、小节和其中的知识点，输出层级化 JSON 树。"
    "只输出 JSON，不要输出任何解释、Markdown 代码块或多余文字。"
)

_OUTPUT_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "book_title": "教材的真实书名（如：人教版八年级上册数学；从封面/目录/正文推断，8字以内，不要带文件扩展名）",
  "title": "教材标题（可简写）",
  "summary": "教材整体简介，一两句话",
  "children": [
    {
      "title": "第1章 章节标题",
      "summary": "本章内容概述，一两句话",
      "page": 12,
      "children": [
        {"title": "1.1 小节标题", "summary": "本小节概述", "page": 12, "children": [
          {"title": "知识点：xxx", "summary": "该知识点的要点说明，2-4 句", "page": 13}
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
6. children 必须是数组；没有子级时省略该字段即可。
7. book_title 尽量从封面、目录页、页眉推断完整书名；推断不出就按学科+学段概括。
8. page 是该节点内容在教材 PDF 中的起始页码（1-based 整数，取自页眉页脚或正文顺序推断）；
   没有把握时填 null，绝不要编造。"""

_CHUNK_FORMAT = """输出格式（严格遵守，不要包含多余字段）：
{
  "book_title": "若本块含封面/目录/页眉能推断出教材真实书名则填写，否则留空字符串",
  "nodes": [
    {"title": "本块内的小节/知识点标题（保留原文编号如 N.M）",
     "summary": "该节点内容概述，1-3 句",
     "page": 12,
     "children": [
       {"title": "知识点：xxx", "summary": "要点说明，1-3 句", "page": 13}
     ]}
  ]
}
要求：
1. nodes 是本块文本里出现的顶级结构（小节或章），按原文顺序排列。
2. 忠实原文，不要编造文本中没有的内容。
3. children 必须是数组；没有子级时省略该字段即可。
4. page 是该节点在本块文本中首次出现的页码（1-based 整数）；块首会标注起始页码，
   按内容顺序推断；没有把握填 null，不要编造。"""

# 章节/小节标题行：第N章、第N节、N.M、N.M.K 等（用于提取块标题）
_CHAPTER_RE = re.compile(
    r"^(?P<head>(?:第\s*[0-9一二三四五六七八九十百]+\s*[章节讲单元篇])"
    r"|(?P<num>\d+(?:\.\d+){1,3})[.、:：\s])",
    re.M,
)

# 仅章级标题：第N章/节/讲/单元/篇（用于确定切分点，小节随所属章保持在同一块）
_CHAPTER_ONLY_RE = re.compile(r"^第\s*[0-9一二三四五六七八九十百]+\s*[章节讲单元篇]", re.M)

# 数字编号前缀（用于合并时按层级归位）：返回元组，如 ("1",) 或 ("1","2")
_NUM_PREFIX_RE = re.compile(r"^(?:第\s*)?(\d+)(?:(?:[章章节节讲单元篇])|\s*((?:\.\d+)+))")

# 中文数字 → 阿拉伯数字（用于"第十三章"这类标题的编号归位）
_CN_NUM = {
    "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
    "六": 6, "七": 7, "八": 8, "九": 9, "十": 10,
}
# "第N章/节"（N 为阿拉伯或中文数字，允许后缀空白和页码残留）
_CN_CHAPTER_RE = re.compile(
    r"^第\s*([0-9一二三四五六七八九十]+)\s*[章节讲单元篇]"
)
# 标题尾部的杂散页码残留（如 "三角形 ５" 的全角５、半角5）
_TRAILING_PAGE_NUM_RE = re.compile(r"[\s　]*[0-9０-９]{1,4}\s*$")

# ---------------------------------------------------------------------------
# 知识树清洗：习题节点剔除 + 同名子节点合并
# ---------------------------------------------------------------------------

# 习题/练习特征前缀：这些是题目而不是知识点
_EXERCISE_TITLE_RE = re.compile(
    r"^(复习题|复习问题|习题|练习|测试题|复习巩固|综合运用|拓广探索"
    r"|求|证明|下列|已知|如图|计算|填空|选择题|判断题|解[::得])"
)

# 纯数字/页码标题（"13."、"25"、"第3页"）
_PURE_NUMBER_RE = re.compile(
    r"^(?:第?\s*[0-9０-９]{1,4}\s*[页]?$|[0-9０-９]{1,3}[.、:：]\s*$)"
)

# 完全同名合并时判断"高度相似"的阈值：编辑距离粗略用字符重合率
def _is_exercise_title(title: str) -> bool:
    """判断是否习题/练习节点（应剔除，不是知识点）。"""
    t = title.strip()
    if not t:
        return True
    if _PURE_NUMBER_RE.match(t):
        return True
    # 以"？/?"结尾且以疑问引导词开头 → 是问题不是知识点
    return bool(_EXERCISE_TITLE_RE.match(t))


def _similar_titles(a: str, b: str) -> bool:
    """判断两个标题是否高度相似（去空白/标点后一致，或一方包含另一方）。"""
    def norm(s: str) -> str:
        return re.sub(r"[\s：:，,。·（）()\[\]【】-]+", "", s)
    na, nb = norm(a), norm(b)
    if not na or not nb:
        return False
    return na == nb or na in nb or nb in na


def _clean_tree(node: dict[str, Any], parent_title: str = "") -> dict[str, Any] | None:
    """递归清洗知识树：

    1. 剔除习题/纯数字节点；
    2. 同父下完全同名或高度相似的子节点合并（子级递归并入）；
    3. 节点自嵌套（子节点标题与父节点相同）直接丢弃。
    返回 None 表示该节点应被剔除。
    """
    title = (node.get("title") or "").strip()
    if _is_exercise_title(title):
        return None
    if parent_title and _similar_titles(title, parent_title):
        # 自嵌套：子节点与父同名（页眉重复导致），丢弃
        return None

    # 先递归清洗子级
    cleaned_children: list[dict[str, Any]] = []
    for child in node.get("children") or []:
        cleaned = _clean_tree(child, title)
        if cleaned is not None:
            cleaned_children.append(cleaned)

    # 同父下去重合并：完全同名直接合并；高度相似并入第一个
    merged: list[dict[str, Any]] = []
    for child in cleaned_children:
        target = next(
            (m for m in merged if _similar_titles(m["title"], child["title"])), None
        )
        if target is not None:
            target.setdefault("children", []).extend(child.get("children") or [])
            # 摘要取更长的那个
            if len(child.get("summary") or "") > len(target.get("summary") or ""):
                target["summary"] = child["summary"]
        else:
            merged.append(child)

    result: dict[str, Any] = {"title": title, "summary": node.get("summary") or ""}
    if merged:
        result["children"] = merged
    return result


def _cn_to_int(s: str) -> int | None:
    """中文/阿拉伯数字串转 int；支持 十一/二十/二十三 组合。"""
    s = s.strip()
    if s.isdigit():
        return int(s)
    if s in _CN_NUM:
        return _CN_NUM[s]
    if "十" in s:
        parts = s.split("十")
        tens = _CN_NUM.get(parts[0], 1) if parts[0] else 1
        ones = _CN_NUM.get(parts[1], 0) if len(parts) > 1 and parts[1] else 0
        return tens * 10 + ones
    return None


def _clean_chapter_title(title: str) -> str:
    """去掉章节标题尾部的页码残留（PDF 页眉页脚混入）。"""
    return _TRAILING_PAGE_NUM_RE.sub("", title).strip()


def _num_prefix(title: str) -> tuple[str, ...] | None:
    """从标题提取编号路径：'第1章 x'→('1',)，'1.2 x'→('1','2')，
    '第十三章 x'→('13',)。识别不了返回 None。"""
    t = title.strip()
    # 中文数字章标题：第十三章 / 第二节 / 第三单元
    m = _CN_CHAPTER_RE.match(t)
    if m:
        n = _cn_to_int(m.group(1))
        if n is not None:
            return (str(n),)
    # 阿拉伯编号：第1章 / 1.2 / 1.2.3
    m = _NUM_PREFIX_RE.match(t)
    if m:
        first = m.group(1)
        rest = m.group(2)
        if rest:
            return (first, *rest.lstrip(".").split("."))
        return (first,)
    return None


def _page_index_for_chunks(text: str, chunks: list[str], pages: list[str]) -> list[int | None]:
    """为每个文本块推断起始页码（1-based）：用块首 40 字在逐页文本里定位。

    找不到返回 None（不编造）。非 PDF（pages 为空）时全部 None。
    """
    if not pages:
        return [None] * len(chunks)
    norm_pages = [re.sub(r"\s+", "", p or "") for p in pages]
    out: list[int | None] = []
    cursor = 0  # 页码单调前进，避免目录页/重复标题误命中
    for chunk in chunks:
        probe = re.sub(r"\s+", "", chunk[:40])
        found: int | None = None
        if probe:
            for i in range(cursor, len(norm_pages)):
                if probe[:24] and probe[:24] in norm_pages[i]:
                    found = i + 1
                    break
            if found is None:  # 放宽到前 12 字
                for i in range(cursor, len(norm_pages)):
                    if probe[:12] and probe[:12] in norm_pages[i]:
                        found = i + 1
                        break
        if found is not None:
            cursor = found - 1
        out.append(found)
    return out


def split_into_chunks(text: str) -> list[str]:
    """把长文本切成适合单次调用的块：按"章"级标题切分。

    小节（N.M）不作为切分点——同章的小节保持在同一块里，
    模型一次就能看到整章的结构。单章仍超长时按段落硬切。
    """
    marks: list[int] = [m.start() for m in _CHAPTER_ONLY_RE.finditer(text)]

    bounds: list[int] = [0]
    for pos in marks:
        if pos - bounds[-1] > 0:
            bounds.append(pos)
    bounds.append(len(text))

    raw_chunks = [text[a:b].strip() for a, b in zip(bounds, bounds[1:]) if text[a:b].strip()]

    # 无章级标题时整体作为一块
    if not raw_chunks:
        raw_chunks = [text.strip()]

    # 对仍然过长的块按段落硬切
    chunks: list[str] = []
    for chunk in raw_chunks:
        if len(chunk) <= _CHUNK_SIZE:
            chunks.append(chunk)
            continue
        chunks.extend(_split_by_paragraphs(chunk))
    return chunks


def _split_by_paragraphs(chunk: str) -> list[str]:
    """按段落边界把超长块切成 ≤_CHUNK_SIZE 的小块。"""
    paras = [p.strip() for p in chunk.split("\n") if p.strip()]
    parts: list[str] = []
    buf: list[str] = []
    size = 0
    for p in paras:
        # 单段超限也要切（极端情况：一整段无换行）
        while len(p) > _CHUNK_SIZE:
            if buf:
                parts.append("\n".join(buf))
                buf, size = [], 0
            parts.append(p[:_CHUNK_SIZE])
            p = p[_CHUNK_SIZE:]
        if size + len(p) > _CHUNK_SIZE and buf:
            parts.append("\n".join(buf))
            buf, size = [], 0
        buf.append(p)
        size += len(p) + 1
    if buf:
        parts.append("\n".join(buf))
    return parts


def _first_title(chunk: str) -> str | None:
    """取块内第一个章节标题行文本，作为该块的挂载标题。"""
    m = _CHAPTER_RE.search(chunk)
    if m is None:
        return None
    line_end = chunk.find("\n", m.start())
    line = chunk[m.start() : line_end if line_end != -1 else len(chunk)].strip()
    return line[:80] or None


def _parse_chunk_response(content: str) -> tuple[list[dict[str, Any]], str]:
    """解析单块的模型输出，返回 (规整后的 nodes 数组, book_title 线索)。"""
    data = safe_loads(content)
    book_title = ""
    if isinstance(data, dict):
        book_title = str(data.get("book_title") or "").strip()[:60]
    if isinstance(data, list):
        nodes = data
    elif isinstance(data, dict):
        nodes = data.get("nodes") or data.get("children") or []
    else:
        raise ValueError("模型输出不是 JSON 对象/数组")
    if not isinstance(nodes, list):
        raise ValueError("模型输出缺少 nodes 数组")
    return [n for n in nodes if isinstance(n, dict) and n.get("title")], book_title


def parse_chunk(
    chunk: str, hint: str | None, retries: int = 2, start_page: int | None = None
) -> tuple[list[dict[str, Any]], str]:
    """对单块调用 DeepSeek，提取局部节点列表与书名线索。

    偶发空响应/网络抖动自动重试（间隔递增）；重试耗尽后抛出，
    由调用方决定跳过还是终止。
    """
    hint_line = f"（该块所属章节可能是：{hint}）" if hint else ""
    page_line = f"（本块从教材第 {start_page} 页开始，page 字段据此顺序推断）" if start_page else ""
    prompt = (
        f"以下是教材的一个片段{hint_line}{page_line}，请提取其中的章节/小节/知识点，"
        f"按指定格式输出 JSON。\n\n{_CHUNK_FORMAT}\n\n教材片段：\n{chunk}"
    )
    last_exc: Exception | None = None
    for attempt in range(retries + 1):
        try:
            content = chat_json(prompt, system=_SYSTEM_PROMPT)
            return _parse_chunk_response(content)
        except DeepSeekError as exc:
            last_exc = exc
            logger.warning(
                "块解析第 %d 次尝试失败（hint=%s）: %s", attempt + 1, hint, exc
            )
            if attempt < retries:
                time.sleep(2 * (attempt + 1))
    assert last_exc is not None
    raise last_exc


def _sanitize_node(node: dict[str, Any], depth: int = 0) -> dict[str, Any]:
    """规整节点结构：title/summary 转字符串并截断，children 递归处理。"""
    cleaned: dict[str, Any] = {
        "title": str(node.get("title") or "").strip()[:120] or "未命名节点",
        "summary": str(node.get("summary") or "").strip()[:500],
    }
    children = node.get("children")
    if isinstance(children, list) and children and depth < _MAX_DEPTH:
        cleaned["children"] = [
            _sanitize_node(c, depth + 1)
            for c in children
            if isinstance(c, dict) and (c.get("title") or "").strip()
        ]
    return cleaned


def _find_or_create_chapter(
    root: dict[str, Any],
    index: dict[tuple[str, ...], dict[str, Any]],
    num: tuple[str, ...],
    title: str,
) -> dict[str, Any]:
    """按编号路径在树中定位/创建章节容器（支持章下直接挂小节）。"""
    if num in index:
        return index[num]
    parent_num = num[:-1]
    parent = (
        _find_or_create_chapter(root, index, parent_num, "")
        if parent_num
        else root
    )
    node = _sanitize_node({"title": title, "summary": ""})
    parent.setdefault("children", []).append(node)
    index[num] = node
    return node


def _pick_book_title(chunk_results: list[dict[str, Any]]) -> str:
    """块结果里第一个非空 book_title 胜出（首块通常含封面）。"""
    for r in chunk_results:
        if not isinstance(r, dict):
            continue
        bt = str(r.get("book_title") or "").strip()
        if bt:
            return bt[:60]
    return ""


def merge_trees(
    material_title: str,
    chunk_results: list[tuple[str | None, list[dict[str, Any]]]],
) -> dict[str, Any]:
    """把各块的局部节点归并成一棵完整树。

    节点归位规则：标题带编号前缀（第1章 / 1.2）的按编号层级
    挂到对应章节下；无编号的按块标题挂到对应章，块标题也无则挂根。
    """
    root: dict[str, Any] = {
        "title": "知识体系",
        "summary": f"《{material_title}》的章节与知识点结构，由 AI 从教材文本中提取。",
        "children": [],
    }
    chapter_index: dict[tuple[str, ...], dict[str, Any]] = {}
    hint_key: str | None = None
    hint_chapter: dict[str, Any] | None = None

    for hint, nodes in chunk_results:
        if hint:
            hint = _clean_chapter_title(hint)  # 去掉页眉带入的页码残留
            m = _CHAPTER_ONLY_RE.match(hint)
            hint_key = m.group(0).strip() if m else hint
            # 章级提示：定位/创建该章容器
            num = _num_prefix(hint)
            if num:
                hint_chapter = _find_or_create_chapter(root, chapter_index, num, hint)
            else:
                # 无编号的章标题：按标题文本去重
                existing = next(
                    (c for c in root["children"] if c["title"] == hint), None
                )
                hint_chapter = existing or _sanitize_node({"title": hint, "summary": ""})
                if existing is None:
                    root["children"].append(hint_chapter)
        else:
            # 无块标题的零散块：挂根下
            hint_key = None
            hint_chapter = None

        container = hint_chapter if hint_key else root

        for n in nodes:
            cleaned = _sanitize_node(n)
            # 清理标题页码残留（PDF 页眉 "第十三章 三角形 ５" → "第十三章 三角形"）
            cleaned["title"] = _clean_chapter_title(cleaned["title"])
            # 节点自带编号前缀时按编号归位（如块内模型输出 1.2 小节）
            num = _num_prefix(cleaned["title"])
            if num and len(num) >= 2:
                target = _find_or_create_chapter(root, chapter_index, num, cleaned["title"])
                # 保留模型生成的摘要
                if cleaned["summary"]:
                    target["summary"] = cleaned["summary"]
                # 编号节点自身的子级也并入
                for child in cleaned.get("children") or []:
                    target.setdefault("children", []).append(child)
            else:
                container.setdefault("children", []).append(cleaned)

    # ---- 后处理：无编号根级节点并入同名编号章 ----
    # PDF 页眉常丢失编号，模型可能输出裸标题"三角形"；与"第十三章 三角形"
    # 实为同章，合并避免重复。
    numbered: dict[str, dict[str, Any]] = {}
    for child in root["children"]:
        num = _num_prefix(child["title"])
        if num:
            # 用去页码后的核心名做键（"第十三章 三角形" → "三角形"）
            core = _TRAILING_PAGE_NUM_RE.sub("", child["title"]).strip()
            core = _CN_CHAPTER_RE.sub("", core).strip()
            if core:
                numbered[core] = child
    deduped: list[dict[str, Any]] = []
    for child in root["children"]:
        num = _num_prefix(child["title"])
        if num:
            deduped.append(child)
            continue
        core = child["title"].strip()
        target = numbered.get(core)
        if target is not None:
            # 并入编号章（子节点放前面，保留先出现的内容顺序）
            target.setdefault("children", [])
            target["children"] = list(child.get("children") or []) + target["children"]
            if child.get("summary") and not target.get("summary"):
                target["summary"] = child["summary"]
        else:
            deduped.append(child)
    root["children"] = deduped

    if not root["children"]:
        raise ValueError("未能从教材中提取出任何章节或知识点")

    # ---- 最终清洗：习题剔除 + 同名合并 + 自嵌套去除 ----
    cleaned = _clean_tree(root)
    if cleaned is None or not (cleaned.get("children") or []):
        raise ValueError("未能从教材中提取出任何章节或知识点")

    # ---- 形态治理：降维到 3 层 + 根级超限归组 ----
    from .tree_shape import apply_shape_rules

    return apply_shape_rules(cleaned)


def _parse_response(content: str) -> dict:
    """短文本路径：把模型返回的 JSON 字符串解析为树，并对结构做兜底。"""
    data = safe_loads(content)
    if not isinstance(data, dict):
        raise ValueError("模型输出不是 JSON 对象")
    tree = data.get("tree", data)
    if not isinstance(tree, dict):
        raise ValueError("模型输出缺少树形结构")
    return tree


def _set_progress(material_id: int, done: int, total: int) -> None:
    """在独立短会话中更新分块解析进度（后台线程与请求线程不共享 Session）。"""
    from .database import SessionLocal

    db = SessionLocal()
    try:
        material = db.get(models.Material, material_id)
        if material is not None:
            material.parse_progress = f"{done}/{total}"
            db.commit()
    except Exception:  # noqa: BLE001 - 进度更新失败不影响解析本身
        logger.warning("更新解析进度失败（material %s）", material_id, exc_info=True)
    finally:
        db.close()


def parse_material(material_id: int) -> None:
    """解析一份教材，把结果写回该 Material 记录。

    长文本（>2 万字）自动走分块解析；短文本单次请求。
    设计为可在后台线程/任务中调用；内部自行打开数据库会话。
    所有异常都会落到 parse_error 字段。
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
        title = material.original_name
        book_title_acc = ""  # AI 提取的真实书名（两条解析路径共用）

        if len(text) > _CHUNK_THRESHOLD:
            # ---- 分块解析路径 ----
            chunks = split_into_chunks(text)
            # PDF：为每块推断起始页码，让 AI 输出的 page 有锚点
            chunk_pages: list[int | None] = [None] * len(chunks)
            try:
                from .extractors import extract_pdf_pages

                chunk_pages = _page_index_for_chunks(text, chunks, extract_pdf_pages(material))
                if any(chunk_pages):
                    logger.info("分块起始页码推断完成：%s", chunk_pages[:6])
            except Exception:  # noqa: BLE001 - 页码推断失败不影响解析
                logger.warning("分块页码推断失败（继续无页码解析）", exc_info=True)
            logger.info(
                "material %s 文本 %d 字，分块解析（%d 块）", material_id, len(text), len(chunks)
            )
            total = len(chunks)
            _set_progress(material_id, 0, total)
            results: list[tuple[str | None, list[dict[str, Any]]]] = []
            failed_blocks = 0
            for i, chunk in enumerate(chunks, 1):
                hint = _first_title(chunk)
                logger.info("解析块 %d/%d（%d 字，标题=%s）", i, total, len(chunk), hint)
                try:
                    nodes, chunk_book_title = parse_chunk(chunk, hint, start_page=chunk_pages[i - 1])
                    if chunk_book_title and not book_title_acc:
                        book_title_acc = chunk_book_title
                        logger.info("提取到书名（块内）: %s", book_title_acc)
                except (DeepSeekError, ValueError, json.JSONDecodeError) as exc:
                    # 单块失败不报废整体：记录并跳过，最后在错误信息里注明
                    failed_blocks += 1
                    logger.warning("块 %d/%d 解析失败已跳过: %s", i, total, exc)
                    _set_progress(material_id, i, total)
                    continue
                results.append((hint, nodes))
                _set_progress(material_id, i, total)
                if not nodes:
                    logger.warning("块 %d 未提取到节点，跳过", i)
            if failed_blocks and not results:
                raise DeepSeekError(f"全部 {total} 个分块均解析失败，可能是 AI 服务暂时不可用，请稍后重试")
            tree = merge_trees(title, results)
            if failed_blocks:
                logger.warning("material %s: %d/%d 块解析失败被跳过", material_id, failed_blocks, total)
        else:
            # ---- 短文本单次路径 ----
            prompt = (
                "请分析下面的教材文本，提取章节和知识点，"
                f"按指定格式输出 JSON 树。\n\n{_OUTPUT_FORMAT}\n\n教材文本：\n{text}"
            )
            content = chat_json(prompt, system=_SYSTEM_PROMPT)
            tree = _parse_response(content)
            if isinstance(tree, dict):
                book_title_acc = str(tree.pop("book_title", "") or "").strip()[:60]

        # 把树序列化回数据库（原始 JSON 字符串），并清空进度
        material.knowledge_tree = json.dumps(tree, ensure_ascii=False)
        material.parse_status = models.PARSE_DONE
        material.parse_progress = ""
        db.commit()

        # PDF 伴读：为节点标注起始页码（fail-soft，非 PDF 跳过）
        try:
            from .extractors import extract_pdf_pages
            from .page_map import annotate_page_numbers, assign_page_ranges

            pages = extract_pdf_pages(material)
            hits = annotate_page_numbers(tree, pages)
            ranges = assign_page_ranges(tree, len(pages)) if hits else 0
            if ranges:
                logger.info("material %s: %d 个节点推算起止页", material_id, ranges)
            if hits:
                material.knowledge_tree = json.dumps(tree, ensure_ascii=False)
                db.commit()
                logger.info("material %s: %d 个节点标注了页码", material_id, hits)
        except Exception:  # noqa: BLE001
            logger.warning("页码标注失败（material %s）", material_id, exc_info=True)

        # 展示名：AI 提取的 book_title 优先，规则提炼（book_title.py）兜底
        try:
            if not book_title_acc:
                from .book_title import derive_display_name

                book_title_acc = derive_display_name(tree, material.original_name)
            if book_title_acc:
                material.display_name = book_title_acc
                db.commit()
                logger.info("material %s 展示名: %s", material_id, material.display_name)
        except Exception:  # noqa: BLE001
            logger.warning("书名提取失败（material %s）", material_id, exc_info=True)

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
        material.parse_progress = ""
        db.commit()

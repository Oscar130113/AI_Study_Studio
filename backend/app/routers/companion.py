"""教材伴读接口。

POST /api/materials/{id}/companion
  body: {page: int}
  → 从 PDF 提取该页文本（±1 页上下文）→ DeepSeek 生成伴读脚本
    （口语讲解分段 + 逐字命中的教材原文关键句）→ 每段 edge-tts
    合成（真人音色 + 词级毫秒时间戳）→ 一次返回全部段落数据。
"""
import asyncio
import base64
import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..companion import generate_companion_script, generate_scope_script
from ..database import get_db
from ..deepseek_client import DeepSeekError
from ..extractors import ExtractionError, extract_pdf_pages
from ..models import Material
from ..settings import load_settings
from ..tts_studio import TTS_DIR, synthesize_with_timestamps

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["companion"])


class CompanionRequest(BaseModel):
    study_mode: str = Field(default="self", pattern="^(self|tutor)$")
    # 兼容旧调用：单页模式（无 node_title 时）
    page: int = Field(default=1, ge=1, le=2000)
    # 知识点范围备课（推荐）：一次性覆盖 page_start..page_end
    node_title: str | None = Field(default=None, max_length=255)
    page_start: int | None = Field(default=None, ge=1, le=2000)
    page_end: int | None = Field(default=None, ge=1, le=2000)


def _find_node_range(tree: dict, title: str) -> tuple[int | None, int | None]:
    """在知识树里按标题找节点的 (page_start, page_end)。"""
    found: list[tuple[int | None, int | None]] = []

    def walk(node: dict) -> None:
        if (node.get("title") or "").strip() == title.strip():
            found.append((node.get("page"), node.get("page_end")))
        for ch in node.get("children") or []:
            walk(ch)

    walk(tree)
    return found[0] if found else (None, None)


def _neighbor_end(tree: dict, title: str, page_start: int) -> int | None:
    """兜底：按树中下一个有 page 的节点推算范围终点。"""
    flat: list[dict] = []

    def walk(node: dict) -> None:
        flat.append(node)
        for ch in node.get("children") or []:
            walk(ch)

    walk(tree)
    idx = next((i for i, n in enumerate(flat) if (n.get("title") or "").strip() == title.strip()), None)
    if idx is None:
        return None
    for nxt in flat[idx + 1:]:
        p = nxt.get("page")
        if isinstance(p, int) and p > page_start:
            return p - 1
    return None


@router.post("/materials/{material_id}/companion/scope")
async def companion_scope(material_id: int, req: CompanionRequest, db: Session = Depends(get_db)) -> dict:
    """按知识点页码范围一次性备课（跨页连续讲解，不再逐页生成）。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    if material.extension != ".pdf":
        raise HTTPException(status_code=400, detail="教材伴读仅支持 PDF")

    try:
        pages = extract_pdf_pages(material)
    except ExtractionError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if not pages:
        raise HTTPException(status_code=400, detail="该 PDF 没有可读文本层")

    total = len(pages)
    # ── 范围解析：显式参数 > 知识树 > 兜底推算 ──
    start, end = req.page_start, req.page_end
    node_title = (req.node_title or "").strip()
    # 占位标题（前端无节点上下文时的默认值）视为无标题
    if node_title in {"教材伴读", "本节内容", "教材伴读（第 1 页）"}:
        node_title = ""
    tree = None
    if material.knowledge_tree:
        try:
            tree = json.loads(material.knowledge_tree)
        except json.JSONDecodeError:
            tree = None
    if tree and node_title and (start is None or end is None):
        t_start, t_end = _find_node_range(tree, node_title)
        start = start or t_start
        end = end or t_end
    explicit_start = start  # 记住请求显式给的起点
    if start is None:
        start = req.page
    # 兜底：起始页若是封面/目录（文本层薄或无正文），后移到第一个内容页
    # 无知识点上下文时：跳过封面/目录/空白页，从第一个"有正文"的页开始
    if not node_title:
        start = min(start, req.page or start)
        try:
            from ..page_map import _looks_like_toc

            probe = start
            while probe <= min(total, start + 15):
                txt = (pages[probe - 1] or "").strip()
                # 封面/版权页特征：(cid:x) 占位符多、或正文太短
                cid_ratio = txt.count("(cid:") / max(1, len(txt) / 40)
                if len(txt) >= 300 and cid_ratio < 3 and not _looks_like_toc(txt):
                    break
                probe += 1
            if probe <= total:
                start = probe
            # 起点变了 → 结束页也随之重算（不沿用基于旧起点的范围）
            if start != explicit_start:
                end = None
        except Exception:  # noqa: BLE001
            pass
    if end is None:
        if tree and node_title:
            end = _neighbor_end(tree, node_title, start)
        end = end or min(start + 3, total)  # 兜底：至少覆盖起始页及后续 3 页
    start = max(1, min(start, total))
    end = max(start, min(end, total))
    # 范围过大（>25 页）收窄，保证备课稿质量（整体仍是同一份稿）
    if end - start + 1 > 25:
        end = start + 24

    scope_parts: list[str] = []
    for pno in range(start, end + 1):
        txt = (pages[pno - 1] or "").strip()
        if txt:
            scope_parts.append(f"[第{pno}页]\n{txt}")
    scope_text = "\n\n".join(scope_parts)
    if not scope_text.strip():
        raise HTTPException(status_code=400, detail="该页码范围没有可读文本（可能是扫描图片页）")
    # 文本量控制：单次备课不超过约 9000 字
    scope_text = scope_text[:9000]

    display = material.display_name or material.original_name
    subject_hint = next(
        (s for s in ["数学", "物理", "化学", "生物", "语文", "英语", "历史", "地理"] if s in display),
        "通用",
    )

    try:
        script = generate_scope_script(
            scope_text, node_title or "本节内容", start, end, subject_hint, study_mode=req.study_mode
        )
    except (DeepSeekError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"备课失败：{exc}") from exc

    voice = load_settings().get("tts_voice") or "zh-CN-XiaoxiaoNeural"

    # 并行合成各段音频（串行 10 段要 60s+，并行约 10s；gather 保序）
    async def _synth(seg: dict) -> dict:
        narration = seg["narration"]
        try:
            tts = await synthesize_with_timestamps(narration, voice)
        except RuntimeError as exc:
            logger.warning("备课段落合成失败: %s", exc)
            return {"page": seg["page"], "narration": narration, "keyquotes": seg["keyquotes"], "audio": None}
        fid = tts["audio_url"].rsplit("/", 1)[-1]
        mp3 = TTS_DIR / f"{fid}.mp3"
        return {
            "page": seg["page"],
            "narration": narration,
            "keyquotes": seg["keyquotes"],
            "audio_base64": base64.b64encode(mp3.read_bytes()).decode("ascii"),
            "boundaries": [
                {
                    "offset_ms": round(float(t.get("offset", 0)) * 1000),
                    "duration_ms": round(float(t.get("duration", 0)) * 1000),
                    "text": t.get("text", ""),
                }
                for t in tts.get("tokens", [])
            ],
            "duration": tts.get("duration"),
        }

    segs_out = await asyncio.gather(*(_synth(seg) for seg in script["segments"]))

    return {
        "node_title": node_title,
        "page_start": start,
        "page_end": end,
        "total_pages": total,
        "voice": voice,
        "subject_hint": subject_hint,
        "segments": segs_out,
    }


@router.post("/materials/{material_id}/companion")
async def companion(material_id: int, req: CompanionRequest, db: Session = Depends(get_db)) -> dict:
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    if material.extension != ".pdf":
        raise HTTPException(status_code=400, detail="教材伴读仅支持 PDF")

    try:
        pages = extract_pdf_pages(material)
    except ExtractionError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if not pages or req.page > len(pages):
        raise HTTPException(status_code=400, detail="页码超出范围")

    page_text = pages[req.page - 1]
    if not page_text.strip():
        raise HTTPException(status_code=400, detail="该页没有可读文本（可能是扫描图片页）")
    # 上下文：前后各一页
    ctx_parts = []
    if req.page > 1:
        ctx_parts.append(pages[req.page - 2][:800])
    if req.page < len(pages):
        ctx_parts.append(pages[req.page][:800])
    context_text = "\n".join(ctx_parts)

    # 学科提示：从书名猜（数学/物理…），帮助 DeepSeek 侧重公式
    display = material.display_name or material.original_name
    subject_hint = next(
        (s for s in ["数学", "物理", "化学", "生物", "语文", "英语", "历史", "地理"] if s in display),
        "通用",
    )

    try:
        script = generate_companion_script(page_text, context_text, subject_hint, study_mode=req.study_mode)
    except (DeepSeekError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"伴读脚本生成失败：{exc}") from exc

    # 每段合成音频（音色走用户设置）
    voice = load_settings().get("tts_voice") or "zh-CN-XiaoxiaoNeural"
    segs_out = []
    for i, seg in enumerate(script["segments"]):
        narration = seg["narration"]
        try:
            tts = await synthesize_with_timestamps(narration, voice)
        except RuntimeError as exc:
            logger.warning("伴读第 %d 段合成失败: %s", i + 1, exc)
            segs_out.append({"narration": narration, "keyquotes": seg["keyquotes"], "audio": None})
            continue
        fid = tts["audio_url"].rsplit("/", 1)[-1]
        mp3 = TTS_DIR / f"{fid}.mp3"
        segs_out.append(
            {
                "narration": narration,
                "keyquotes": seg["keyquotes"],
                "audio_base64": base64.b64encode(mp3.read_bytes()).decode("ascii"),
                "boundaries": [
                    {
                        "offset_ms": round(float(t.get("offset", 0)) * 1000),
                        "duration_ms": round(float(t.get("duration", 0)) * 1000),
                        "text": t.get("text", ""),
                    }
                    for t in tts.get("tokens", [])
                ],
                "duration": tts.get("duration"),
            }
        )

    return {
        "page": req.page,
        "voice": voice,
        "subject_hint": subject_hint,
        "segments": segs_out,
        "total_pages": len(pages),
    }

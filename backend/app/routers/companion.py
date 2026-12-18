"""教材伴读接口。

POST /api/materials/{id}/companion
  body: {page: int}
  → 从 PDF 提取该页文本（±1 页上下文）→ DeepSeek 生成伴读脚本
    （口语讲解分段 + 逐字命中的教材原文关键句）→ 每段 edge-tts
    合成（真人音色 + 词级毫秒时间戳）→ 一次返回全部段落数据。
"""
import base64
import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..companion import generate_companion_script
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
    page: int = Field(ge=1, le=2000)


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

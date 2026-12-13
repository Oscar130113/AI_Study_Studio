"""tts_studio REST 接口。

POST /api/tts-studio      → {text, voice?} → {audio_url, tokens, duration}
GET  /api/tts-audio/{fid} → 返回 MP3 音频（支持 Range 拖动）
GET  /api/tts-audio/{fid}/timestamps → 时间戳 JSON（音频与时间戳分离加载）
"""
import asyncio
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..tts_studio import TTS_DIR, TS_SUFFIX, DEFAULT_VOICE, load_timestamps, synthesize_with_timestamps, validate_text

router = APIRouter(prefix="/api", tags=["tts-studio"])


class StudioRequest(BaseModel):
    text: str = Field(min_length=1, max_length=6000)
    voice: str = Field(default=DEFAULT_VOICE, max_length=64)
    # tts 引擎：edge-tts（默认）| qwen-tts-local
    engine: str = Field(default="edge-tts", max_length=32)


@router.post("/tts-studio")
async def tts_studio(req: StudioRequest) -> dict:
    """合成音频 + 逐词时间戳，返回 {audio_url, tokens, duration}。"""
    try:
        text = validate_text(req.text)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        result = await synthesize_with_timestamps(text, req.voice, engine=req.engine)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return result


@router.get("/tts-audio/{fid}")
def tts_audio(fid: str) -> FileResponse:
    """返回已合成的 MP3（支持 HTTP Range，前端可拖进度）。"""
    if not fid.isalnum() or len(fid) > 40:
        raise HTTPException(status_code=400, detail="无效的音频 ID")
    path = TTS_DIR / f"{fid}.mp3"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="音频不存在或已过期")
    return FileResponse(
        path,
        media_type="audio/mpeg",
        headers={"Accept-Ranges": "bytes", "Cache-Control": "public, max-age=86400"},
    )


@router.get("/tts-audio/{fid}/timestamps")
def tts_timestamps(fid: str) -> list[dict]:
    """返回该音频的逐词时间戳。"""
    ts = load_timestamps(fid)
    if ts is None:
        raise HTTPException(status_code=404, detail="时间戳不存在")
    return ts

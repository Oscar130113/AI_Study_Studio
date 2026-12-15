"""PDF 伴读同步 TTS 接口。

POST /api/tts/sync → {text, voice?} → {audio_base64, boundaries, duration, voice}
  - audio_base64: MP3 字节（base64），前端 <audio src="data:audio/mpeg;base64,...">
  - boundaries: [{offset_ms, duration_ms, text}, ...] 逐词毫秒时间戳
  - voice 缺省时读用户设置（设置页"老师声音"）
"""
import base64

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..settings import TTS_VOICES, load_settings
from ..tts_studio import TTS_DIR, TS_SUFFIX, synthesize_with_timestamps, validate_text

router = APIRouter(prefix="/api", tags=["tts-sync"])


class SyncRequest(BaseModel):
    text: str = Field(min_length=1, max_length=3000)
    voice: str | None = Field(default=None, max_length=64)


@router.post("/tts/sync")
async def tts_sync(req: SyncRequest) -> dict:
    """合成一句音频 + 逐词时间戳，内联返回（单句体量小，base64 免二次请求）。"""
    try:
        text = validate_text(req.text)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    # 音色：请求显式指定 > 用户设置 > 默认
    voice = req.voice
    if not voice:
        voice = load_settings().get("tts_voice") or "zh-CN-XiaoxiaoNeural"
    if voice not in TTS_VOICES and not voice.startswith("zh-"):
        voice = "zh-CN-XiaoxiaoNeural"

    try:
        result = await synthesize_with_timestamps(text, voice)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    # audio_url: /api/tts-audio/{fid} → 读文件转 base64
    audio_url: str = result.get("audio_url", "")
    fid = audio_url.rsplit("/", 1)[-1]
    mp3_path = TTS_DIR / f"{fid}.mp3"
    if not mp3_path.is_file():
        raise HTTPException(status_code=500, detail="合成音频落盘失败")

    audio_b64 = base64.b64encode(mp3_path.read_bytes()).decode("ascii")

    # tokens（秒）→ boundaries（毫秒，四舍五入整数）
    boundaries = [
        {
            "offset_ms": round(float(t.get("offset", 0)) * 1000),
            "duration_ms": round(float(t.get("duration", 0)) * 1000),
            "text": t.get("text", ""),
        }
        for t in result.get("tokens", [])
    ]

    return {
        "audio_base64": audio_b64,
        "boundaries": boundaries,
        "duration": result.get("duration"),
        "voice": voice,
        "voice_label": TTS_VOICES.get(voice, voice),
    }


# 复用既有音频端点（时间戳接口已存在，此处仅导出路径常量供前端拼 URL）
tts_audio_path = TTS_DIR
ts_suffix = TS_SUFFIX

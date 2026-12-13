"""TTS REST 接口。

POST /api/tts  → 请求体 {text, voice?} → 返回 MP3 音频流（audio/mpeg）。
"""
from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..tts import DEFAULT_VOICE, synthesize_stream, validate_text

router = APIRouter(prefix="/api", tags=["tts"])


class TTSRequest(BaseModel):
    """语音合成请求。"""

    text: str = Field(min_length=1, max_length=6000, description="待朗读的纯文本")
    voice: str = Field(default=DEFAULT_VOICE, max_length=64)


@router.post("/tts")
def text_to_speech(req: TTSRequest) -> StreamingResponse:
    """文本转语音：返回 MP3 音频流，前端直接播放。"""
    try:
        text = validate_text(req.text)
    except ValueError as exc:
        from fastapi import HTTPException

        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return StreamingResponse(
        synthesize_stream(text, req.voice),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            # 告知浏览器这是流式音频，边下边播
            "X-Audio-Stream": "true",
        },
    )

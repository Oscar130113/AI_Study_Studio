"""TTS 语音朗读服务（edge-tts）。

把文本合成为逼真的中文语音（默认 zh-CN-XiaoxiaoNeural 女声），
以 MP3 音频流返回给前端，边合成边传输，首字节延迟低。

设计要点：
- edge-tts 是异步库，这里直接产出 async generator，
  与 FastAPI 的 StreamingResponse 天然契合，无需桥接线程；
- 文本超长时按句切分仍整体合成（edge-tts 内部会分片请求微软服务），
  上限 3000 字，防御异常输入。
"""
from __future__ import annotations

import logging
from typing import AsyncIterator

from edge_tts import Communicate
from edge_tts.exceptions import NoAudioReceived

logger = logging.getLogger(__name__)

# 默认音色：逼真中文女声
DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"
# 单次合成上限（字符），防御异常输入
_MAX_TEXT_LEN = 3000


def validate_text(text: str) -> str:
    """校验并规整待合成文本。"""
    cleaned = (text or "").strip()
    if not cleaned:
        raise ValueError("朗读文本不能为空")
    if len(cleaned) > _MAX_TEXT_LEN:
        cleaned = cleaned[:_MAX_TEXT_LEN]
    return cleaned


async def synthesize_stream(text: str, voice: str = DEFAULT_VOICE) -> AsyncIterator[bytes]:
    """把文本合成为 MP3 音频字节流。

    抛错：
        ValueError: 文本为空。
        RuntimeError: 合成失败（网络/服务异常），message 面向用户。
    """
    cleaned = validate_text(text)
    try:
        communicate = Communicate(cleaned, voice)
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                yield chunk["data"]
    except NoAudioReceived as exc:
        logger.warning("TTS 未收到音频（voice=%s）: %s", voice, exc)
        raise RuntimeError("语音合成服务未返回音频，请稍后重试") from exc
    except Exception as exc:  # noqa: BLE001 - 网络/服务异常统一转用户可读信息
        logger.warning("TTS 合成失败（voice=%s）: %s", voice, exc)
        raise RuntimeError(f"语音合成失败：{exc}") from exc

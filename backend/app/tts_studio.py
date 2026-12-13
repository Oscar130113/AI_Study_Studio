"""高保真 TTS 服务：音频 + 逐词时间戳（tts_studio）。

基于 edge-tts 的 WordBoundary 事件流——微软 Edge 朗读服务在合成时
会逐词发出时间偏移（100ns 单位），天然支持中文按字/词对齐，
无需额外 API Key，且与现有 /api/tts 同源同音色。

接口产物：
- MP3 音频文件落盘到 storage/tts/{uuid}.mp3，经 /api/tts-audio/{fid}
  以静态音频响应返回（支持 Range，可拖动进度条）；
- 时间戳 JSON：[{text, offset, duration}, ...]（秒，float）。

与旧 /api/tts 的关系：旧的流式接口保留为降级方案（无时间戳）。
"""
from __future__ import annotations

import asyncio
import json
import logging
import uuid
from pathlib import Path
from typing import Any

import edge_tts

from .config import STORAGE_DIR

logger = logging.getLogger(__name__)

TTS_DIR = STORAGE_DIR / "tts"
DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"
# 本地 Qwen-TTS 服务地址（需用户自行部署，如 allinone-audio / qwen-tts-local）
QWEN_LOCAL_BASE_URL = "http://127.0.0.1:9880"
_MAX_TEXT_LEN = 3000

# 时间戳文件与音频一起落盘，同步删除
TS_SUFFIX = ".ts.json"


def _ensure_dir() -> None:
    TTS_DIR.mkdir(parents=True, exist_ok=True)


def validate_text(text: str) -> str:
    cleaned = (text or "").strip()
    if not cleaned:
        raise ValueError("朗读文本不能为空")
    if len(cleaned) > _MAX_TEXT_LEN:
        cleaned = cleaned[:_MAX_TEXT_LEN]
    return cleaned


async def synthesize_with_timestamps(
    text: str,
    voice: str = DEFAULT_VOICE,
    engine: str = "edge-tts",
) -> dict[str, Any]:
    """合成音频并逐词记录时间戳，落盘后返回 {audio_url, tokens, duration}。

    engine: "edge-tts"（默认，极速）| "qwen-tts-local"（本地部署，高音质）。
    时间戳单位统一为秒（float）。WordBoundary 的 offset/duration
    原生为 100ns 单位，除以 1e7。
    """
    cleaned = validate_text(text)
    _ensure_dir()

    fid = uuid.uuid4().hex
    audio_path = TTS_DIR / f"{fid}.mp3"
    ts_path = TTS_DIR / f"{fid}{TS_SUFFIX}"

    tokens: list[dict[str, Any]] = []

    if engine == "qwen-tts-local":
        # 本地 Qwen-TTS：只出音频（其 API 不发字级边界），时间戳走均匀估算
        await _synthesize_qwen_local(cleaned, audio_path)
    else:
        communicate = edge_tts.Communicate(cleaned, voice)

        async def _run() -> None:
            with open(audio_path, "wb") as f:
                async for chunk in communicate.stream():
                    if chunk["type"] == "audio":
                        f.write(chunk["data"])
                    elif chunk["type"] == "WordBoundary":
                        tokens.append(
                            {
                                "text": chunk.get("text") or "",
                                # 100ns → 秒
                                "offset": chunk["offset"] / 1e7,
                                "duration": chunk["duration"] / 1e7,
                            }
                        )

        try:
            await asyncio.wait_for(_run(), timeout=120.0)
        except asyncio.TimeoutError as exc:
            logger.warning("TTS 合成超时（voice=%s）", voice)
            raise RuntimeError("语音合成超时，请稍后重试") from exc
        except Exception as exc:  # noqa: BLE001
            logger.warning("TTS 合成失败: %s", exc)
            raise RuntimeError(f"语音合成失败：{exc}") from exc

    if not audio_path.exists() or audio_path.stat().st_size == 0:
        raise RuntimeError("语音合成服务未返回音频，请稍后重试")

    # 时间戳兜底：若服务未发边界事件（个别音色），按均匀分布估算
    if not tokens:
        tokens = _uniform_fallback(cleaned, audio_path)

    ts_path.write_text(json.dumps(tokens, ensure_ascii=False), encoding="utf-8")

    duration = tokens[-1]["offset"] + tokens[-1]["duration"] if tokens else 0.0
    return {
        "audio_url": f"/api/tts-audio/{fid}",
        "tokens": tokens,
        "duration": round(duration, 3),
        "voice": voice,
    }


async def _synthesize_qwen_local(text: str, audio_path: Path) -> None:
    """调用本地 Qwen-TTS 服务合成音频（POST {text} → WAV/MP3 字节）。

    需要用户自行部署（默认 http://127.0.0.1:9880，兼容 GPT-SoVITS 风格
    的简单 HTTP TTS 服务）。未部署时给出清晰错误。
    """
    import httpx

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{QWEN_LOCAL_BASE_URL}/tts",
                json={"text": text, "text_language": "zh"},
            )
        if resp.status_code != 200:
            raise RuntimeError(f"本地 TTS 服务返回 {resp.status_code}")
        data = resp.content
        if not data:
            raise RuntimeError("本地 TTS 服务返回空音频")
        audio_path.write_bytes(data)
    except httpx.HTTPError as exc:
        raise RuntimeError(
            "无法连接本地 Qwen-TTS 服务（默认 127.0.0.1:9880）。"
            "请确认已部署并在设置中切回 edge-tts，或部署后重试。"
        ) from exc


def _uniform_fallback(text: str, audio_path: Path) -> list[dict[str, Any]]:
    # 用 ffprobe 精确测时长（ffmpeg 已确认可用）
    duration = 0.0
    try:
        import subprocess

        out = subprocess.run(
            [
                "ffprobe",
                "-v", "error",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1",
                str(audio_path),
            ],
            capture_output=True,
            text=True,
            timeout=10,
        )
        duration = float(out.stdout.strip() or 0)
    except Exception:  # noqa: BLE001
        pass
    if duration <= 0:
        duration = len(text) * 0.18  # 中文语速粗略估算

    # 按字符切 token（跳过空白）
    chars = [c for c in text if not c.isspace()]
    if not chars:
        return []
    per = duration / len(chars)
    tokens = []
    t = 0.0
    for c in chars:
        tokens.append({"text": c, "offset": round(t, 3), "duration": round(per, 3)})
        t += per
    return tokens


def load_timestamps(fid: str) -> list[dict[str, Any]] | None:
    """读取已落盘的时间戳文件（音频静态响应时同步校验用）。"""
    if not fid.isalnum():
        return None
    p = TTS_DIR / f"{fid}{TS_SUFFIX}"
    if not p.is_file():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None

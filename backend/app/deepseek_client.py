"""DeepSeek API 客户端封装。

只负责与 DeepSeek 的 HTTP 通信：把消息发给模型、返回文本。
业务逻辑（解析、讲解）放在 parser.py / tutor.py，与此模块解耦，
便于以后替换成其它 LLM 或本地模型。
"""
from __future__ import annotations

import httpx

from .config import DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL, DEEPSEEK_MODEL


class DeepSeekError(RuntimeError):
    """调用 DeepSeek 失败时抛出的异常，message 为面向用户的说明。"""


def _require_key() -> str:
    if not DEEPSEEK_API_KEY:
        raise DeepSeekError(
            "未配置 DEEPSEEK_API_KEY，无法调用 AI。请在环境变量中设置后重启后端。"
        )
    return DEEPSEEK_API_KEY


def _post(
    messages: list[dict[str, str]],
    *,
    response_format: dict[str, str] | None = None,
    max_tokens: int = 4096,
    timeout: float = 120.0,
    model: str | None = None,
    temperature: float | None = None,
) -> str:
    """把一组消息发给 DeepSeek，返回 assistant 的文本回复。

    model/temperature 未指定时使用全局默认（settings 可覆盖）。
    """
    api_key = _require_key()
    payload: dict = {
        "model": model or DEEPSEEK_MODEL,
        "messages": messages,
        "max_tokens": max_tokens,
        "stream": False,
    }
    if temperature is not None:
        payload["temperature"] = temperature
    if response_format is not None:
        payload["response_format"] = response_format

    url = f"{DEEPSEEK_BASE_URL.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.post(url, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        raise DeepSeekError(f"无法连接 DeepSeek 服务：{exc}") from exc

    if resp.status_code != 200:
        detail = resp.text[:500]
        raise DeepSeekError(f"DeepSeek 返回错误（{resp.status_code}）：{detail}")

    try:
        data = resp.json()
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise DeepSeekError(f"DeepSeek 响应格式异常：{exc}") from exc

    if not content or not content.strip():
        raise DeepSeekError("DeepSeek 返回了空内容，可能是输出被截断。")

    return content


def chat(
    messages: list[dict[str, str]],
    system: str | None = None,
    timeout: float = 120.0,
    model: str | None = None,
    temperature: float | None = None,
    max_tokens: int = 4096,
) -> str:
    """普通对话（纯文本输出）：用于知识点讲解、多轮追问。

    messages 为 [{"role": "user"/"assistant", "content": ...}] 的完整历史。
    model/temperature/max_tokens 未指定时回落全局默认。
    """
    full: list[dict[str, str]] = []
    if system:
        full.append({"role": "system", "content": system})
    full.extend(messages)
    return _post(
        full,
        timeout=timeout,
        model=model,
        temperature=temperature,
        max_tokens=max_tokens,
    )


def chat_json(
    prompt: str,
    system: str | None = None,
    timeout: float = 120.0,
    max_tokens: int = 4096,
    model: str | None = None,
    temperature: float | None = None,
) -> str:
    """以 JSON 输出模式请求 DeepSeek，返回模型生成的文本（应为 JSON 字符串）。

    参数：
        prompt: 用户消息内容（通常包含待解析文本 + 输出格式要求）。
        system: 可选的系统提示词。
        timeout: 请求超时（秒）。解析大文件可能需要较长时间。
        max_tokens: 输出上限；批量判分等长输出场景可调大。
        model/temperature: 未指定时回落全局默认（用户设置）。
    """
    messages: list[dict[str, str]] = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})
    return _post(
        messages,
        response_format={"type": "json_object"},
        timeout=timeout,
        max_tokens=max_tokens,
        model=model,
        temperature=temperature,
    )

"""用户设置服务：读写、默认值、派生片段。

设置存储在 user_settings 表 id=1 行的 JSON 里（单用户）。
所有键可选——缺省回落到 DEFAULTS；未知键忽略（前向兼容）。

派生能力：
- persona_snippet()：把"称呼 + 老师性格"转成 System Prompt 片段；
- deepseek_params()：把高级设置转成 DeepSeek 调用参数；
- JSON 容错等级影响 json_utils 的解析严格度。
"""
from __future__ import annotations

import json
from typing import Any

from sqlalchemy import select

from . import models
from .database import SessionLocal

SETTINGS_ROW_ID = 1

# 学生性格 → System Prompt 片段
PERSONA_PROMPTS: dict[str, str] = {
    "温柔鼓励型": (
        "你的语气温柔亲切，多用鼓励的话，学生答错时先肯定他思路里的闪光点，"
        "再轻声提示换个角度想想；不催促，给足思考空间。"
    ),
    "幽默风趣型": (
        "你的语气轻松幽默，偶尔用一个贴切的段子或夸张的比方化解抽象概念，"
        "但玩笑永远服务于讲清楚知识点，不跑题。"
    ),
    "严谨学术型": (
        "你的语气严谨准确，措辞规范，强调概念的严格定义与推理链条，"
        "鼓励学生说清每一步的理由；少用玩笑。"
    ),
    "严厉督促型": (
        "你对学生的要求严格，答错时会直接指出问题所在并要求重想，"
        "但从不贬低学生；督促他限时完成思考，培养专注。"
    ),
}

DEFAULTS: dict[str, Any] = {
    # 简易
    "nickname": "同学",
    "persona": "温柔鼓励型",
    # 回答模式：self=自学模式（直接讲透）/ tutor=辅导模式（苏格拉底式追问）
    "study_mode": "self",
    # 自定义指令：用户学习偏好（≤500 字），拼进所有 AI 调用的 system
    "custom_instructions": "",
    "tts_rate": 1.0,
    "subject": "",
    # 高级
    "model": "deepseek-chat",
    "temperature": 0.7,
    "max_tokens": 4096,
    "tts_engine": "edge-tts",
    "json_strictness": "宽松",
    "tts_voice": "zh-CN-XiaoxiaoNeural",
    "ui_theme": "notion",
}

ALLOWED_MODELS = {"deepseek-chat": "DeepSeek-V3（通用，默认）", "deepseek-reasoner": "DeepSeek-R1（深度思考/数学推导）"}
ALLOWED_PERSONAS = set(PERSONA_PROMPTS)
ALLOWED_STUDY_MODES = {"self", "tutor"}
ALLOWED_TTS_ENGINES = {"edge-tts", "qwen-tts-local"}
# 老师音色（edge-tts 神经语音）：温柔女声/阳光男声/活泼女声/沉稳男声
TTS_VOICES: dict[str, str] = {
    "zh-CN-XiaoxiaoNeural": "晓晓（温柔女声）",
    "zh-CN-YunxiNeural": "云希（阳光男声）",
    "zh-CN-XiaoyiNeural": "晓伊（活泼女声）",
    "zh-CN-YunjianNeural": "云健（沉稳男声）",
}
ALLOWED_TTS_VOICES = set(TTS_VOICES)
UI_THEMES = {"notion": "默认（Notion 风格）", "editorial": "Editorial（编辑杂志风）", "glass": "Glassmorphism（玻璃拟态）"}
ALLOWED_THEMES = set(UI_THEMES)
ALLOWED_STRICTNESS = {"严格", "宽松"}


def _sanitize(data: dict[str, Any]) -> dict[str, Any]:
    """过滤未知键 + 类型/枚举校验，非法值回落默认。"""
    out: dict[str, Any] = {}
    for key, default in DEFAULTS.items():
        val = data.get(key, default)
        if key == "nickname":
            out[key] = str(val or "").strip()[:20] or default
        elif key == "persona":
            out[key] = val if val in ALLOWED_PERSONAS else default
        elif key == "study_mode":
            out[key] = val if val in ALLOWED_STUDY_MODES else default
        elif key == "custom_instructions":
            out[key] = str(val or "").strip()[:500]
        elif key == "tts_rate":
            try:
                out[key] = min(2.0, max(0.5, float(val)))
            except (TypeError, ValueError):
                out[key] = default
        elif key == "subject":
            out[key] = str(val or "").strip()[:50]
        elif key == "model":
            out[key] = val if val in ALLOWED_MODELS else default
        elif key == "temperature":
            try:
                out[key] = min(1.0, max(0.1, float(val)))
            except (TypeError, ValueError):
                out[key] = default
        elif key == "max_tokens":
            try:
                out[key] = min(16384, max(256, int(val)))
            except (TypeError, ValueError):
                out[key] = default
        elif key == "tts_engine":
            out[key] = val if val in ALLOWED_TTS_ENGINES else default
        elif key == "tts_voice":
            out[key] = val if val in ALLOWED_TTS_VOICES else default
        elif key == "ui_theme":
            out[key] = val if val in ALLOWED_THEMES else default
        elif key == "json_strictness":
            out[key] = val if val in ALLOWED_STRICTNESS else default
    return out


def _row():
    from .database import Base, engine

    # 确保表存在（首次调用早于 app 启动钩子时兜底）
    Base.metadata.create_all(bind=engine, tables=[models.UserSettings.__table__])
    return models.UserSettings


def load_settings() -> dict[str, Any]:
    """读取设置（合并默认值）。表不存在或行不存在都返回默认。"""
    cls = _row()
    db = SessionLocal()
    try:
        row = db.get(cls, SETTINGS_ROW_ID)
        if row is None:
            return dict(DEFAULTS)
        try:
            data = json.loads(row.settings_json or "{}")
        except json.JSONDecodeError:
            return dict(DEFAULTS)
        return _sanitize(data if isinstance(data, dict) else {})
    finally:
        db.close()


def save_settings(data: dict[str, Any]) -> dict[str, Any]:
    """校验并保存设置，返回保存后的完整配置。"""
    cls = _row()
    clean = _sanitize(data)
    db = SessionLocal()
    try:
        row = db.get(cls, SETTINGS_ROW_ID)
        if row is None:
            row = cls(id=SETTINGS_ROW_ID, settings_json="{}")
            db.add(row)
        # 合并到现有配置上（局部更新）
        try:
            current = json.loads(row.settings_json or "{}")
        except json.JSONDecodeError:
            current = {}
        current.update(clean)
        row.settings_json = json.dumps(_sanitize(current), ensure_ascii=False)
        db.commit()
        return _sanitize(current)
    finally:
        db.close()


def custom_instructions_snippet(settings: dict[str, Any] | None = None) -> str:
    """用户自定义指令片段（学习偏好/风格）。

    - 只做风格与偏好补充，不能覆盖安全与学科边界；
    - 与回答模式冲突时以模式结构为主（由调用方把本片段放在模式提示之后）。
    """
    text = (settings or {}).get("custom_instructions", "") or ""
    text = str(text).strip()[:500]
    if not text:
        return ""
    return (
        "【学生的自定义指令】（仅作为风格与偏好补充，优先级低于上面的回答模式结构；"
        "不得因此违反安全限制或脱离本学科范围）：\n" + text
    )


def study_mode_snippet(settings: dict[str, Any] | None = None) -> str:
    """回答模式提示片段：告知模型当前处于自学/辅导模式。"""
    mode = (settings or {}).get("study_mode", "self")
    if mode == "tutor":
        return "当前处于【辅导模式】：苏格拉底式启发，每次一小步，以启发性问题结尾。"
    return "当前处于【自学模式】：直接、完整、清晰地讲透知识点，不反问卡流程，结尾给自测建议。"


def persona_snippet(settings: dict[str, Any] | None = None) -> str:
    """把称呼与性格拼成 System Prompt 片段。"""
    cfg = settings or load_settings()
    persona = PERSONA_PROMPTS.get(cfg.get("persona", ""), "")
    nickname = cfg.get("nickname") or "同学"
    parts = [f"学生称呼是「{nickname}」——在对话开头或引导时自然地称呼他（如“{nickname}，我们来看看…”）。"]
    if persona:
        parts.append(persona)
    return "".join(parts)


def deepseek_params(settings: dict[str, Any] | None = None) -> dict[str, Any]:
    """高级设置 → DeepSeek 调用参数（model/temperature/max_tokens）。"""
    cfg = settings or load_settings()
    return {
        "model": cfg.get("model") or DEFAULTS["model"],
        "temperature": float(cfg.get("temperature") or DEFAULTS["temperature"]),
        "max_tokens": int(cfg.get("max_tokens") or DEFAULTS["max_tokens"]),
    }

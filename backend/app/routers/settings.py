"""用户设置 REST 接口。

GET /api/settings  → 当前配置（合并默认值）
PUT /api/settings  → 局部更新（未知键忽略），返回保存后的完整配置
"""
from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..settings import ALLOWED_MODELS, ALLOWED_PERSONAS, ALLOWED_TTS_ENGINES, TTS_VOICES, UI_THEMES, load_settings, save_settings

router = APIRouter(prefix="/api", tags=["settings"])


class SettingsUpdate(BaseModel):
    """局部更新：所有字段可选。"""

    nickname: str | None = Field(default=None, max_length=20)
    study_mode: str | None = Field(default=None, pattern="^(self|tutor)$")
    custom_instructions: str | None = Field(default=None, max_length=500)
    persona: str | None = None
    tts_rate: float | None = None
    subject: str | None = Field(default=None, max_length=50)
    model: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    tts_engine: str | None = None
    tts_voice: str | None = None
    ui_theme: str | None = None
    json_strictness: str | None = None


@router.get("/settings")
def get_settings() -> dict:
    """当前配置 + 可选项（前端下拉用）。"""
    cfg = load_settings()
    return {
        "settings": cfg,
        "options": {
            "personas": sorted(ALLOWED_PERSONAS),
            "models": ALLOWED_MODELS,
            "tts_engines": sorted(ALLOWED_TTS_ENGINES),
            "tts_voices": TTS_VOICES,
            "ui_themes": UI_THEMES,
            "json_strictness": ["严格", "宽松"],
            "subjects": ["数学", "物理", "化学", "英语", "语文", "其他"],
        },
    }


@router.put("/settings")
def update_settings(req: SettingsUpdate) -> dict:
    """保存设置（只传需要改的键）。"""
    data = req.model_dump(exclude_none=True)
    saved = save_settings(data)
    return {"settings": saved}

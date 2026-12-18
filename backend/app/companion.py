"""教材伴读服务：AI 老师边讲边在教材上圈画重点。

输入：教材 ID + 当前页文本（含上下文页）。
DeepSeek 生成结构化"伴读脚本"：
  segments: [{ narration（口语化讲解，念给学生的）, keyquotes（本段涉及的教材原文关键句/公式，必须逐字命中原文） }]
再对每段 narration 用 edge-tts 合成音频 + 词级时间戳。

关键句逐字命中是高亮定位的前提：prompt 严格要求"从原文原样摘抄，
一字不改"，后端再做一次 includes 校验并过滤未命中的（fail-soft）。
"""
from __future__ import annotations

import json
import logging
from typing import Any

from .deepseek_client import DeepSeekError, chat_json
from .settings import custom_instructions_snippet, deepseek_params, load_settings, persona_snippet

logger = logging.getLogger(__name__)

_SYSTEM = (
    "你是学生的 AI 老师，正在陪学生读教材。输入是教材当前页与相邻页的原文。"
    "你的任务不是念书，而是像老师陪读一样：用口语把本页的核心讲清楚、"
    "把难点讲透，并在讲解中带学生看教材上的关键原文。"
    "全程中文，口语化，短句，每次讲解总共不超过 6 段。"
    "只输出 JSON，不要输出多余文字。"
)

_FORMAT = """输出格式（严格遵守）：
{
  "segments": [
    {
      "narration": "这段的口语讲解（1-3 句，像老师说话，可以用'你看''注意'这类引导词）",
      "keyquotes": ["本段讲解涉及的教材原文关键句或公式，从原文原样摘抄，一字不改", "…"]
    }
  ]
}
要求：
1. segments 总共 3-6 段，按讲解顺序排列；第一段引入本页主题，最后一段小结。
2. narration 是要念出来的话：口语、自然、有教学感；不出现"本段""如下"这类书面语。
3. keyquotes 必须从原文中【原样摘抄】（连续的一段文字，长度 6-40 字），一字不改、不加标点；
   公式类原文（如 'a²+b²=c²'）也要原样摘抄。每段 0-2 条；没有合适原文就给空数组。
4. 覆盖本页的核心概念、定义、公式、例题；数理化科目重点讲清公式的含义与用法。
5. 如果原文里有明显错误或占位符（如乱码），忽略它。"""


def generate_companion_script(
    page_text: str,
    context_text: str,
    subject_hint: str,
    study_mode: str = "self",
) -> dict[str, Any]:
    """生成伴读脚本：[{narration, keyquotes}]，keyquotes 过滤为逐字命中的。

    - self（自学模式，默认）：连贯讲解本页重点，流畅播报，不等待回答；
    - tutor（辅导模式）：点出关键句并在讲解末尾抛出思考题（不阻塞播放）。
    """
    params = deepseek_params()
    cfg = load_settings()
    mode_extra = (
        "\n\n当前为【辅导模式】：点出本页关键句并简短提问，可在讲解末尾抛出一个思考题"
        "（附在最后一段结尾，不单独成段），其余播报保持流畅、不等待回答。"
        if study_mode == "tutor"
        else "\n\n当前为【自学模式】：连贯讲解本页重点，段落间衔接自然，不反问、不等待回答。"
    )
    system = _SYSTEM + mode_extra + "\n\n" + persona_snippet(cfg) + (
        ("\n\n" + custom_instructions_snippet(cfg)) if custom_instructions_snippet(cfg) else ""
    )
    prompt = (
        f"学科提示：{subject_hint or '通用'}\n\n"
        f"【当前页原文】\n{page_text[:4000]}\n\n"
        f"【相邻页参考（不必讲，仅供理解上下文）】\n{context_text[:1500]}"
        f"\n\n请生成伴读脚本。\n\n{_FORMAT}"
    )
    raw = chat_json(
        prompt,
        system=system,
        model=params["model"],
        temperature=0.5,
        max_tokens=min(params["max_tokens"], 3000),
        timeout=120.0,
    )
    from .json_utils import safe_loads

    data = safe_loads(raw, strict=load_settings().get("json_strictness") == "严格")
    segments = data.get("segments") if isinstance(data, dict) else None
    if not isinstance(segments, list) or not segments:
        raise ValueError("模型未返回 segments")

    out: list[dict[str, Any]] = []
    for seg in segments:
        if not isinstance(seg, dict):
            continue
        narration = str(seg.get("narration") or "").strip()
        if not narration:
            continue
        keys_raw = seg.get("keyquotes") or []
        keys: list[str] = []
        page_norm = _normalize(page_text)
        for k in keys_raw if isinstance(keys_raw, list) else []:
            k_str = str(k).strip()
            # 逐字命中校验（忽略空白差异）：未命中的丢弃（fail-soft）
            if 4 <= len(k_str) <= 120 and _normalize(k_str) in page_norm:
                keys.append(k_str)
        out.append({"narration": narration, "keyquotes": keys})
    if not out:
        raise ValueError("伴读脚本为空")
    return {"segments": out}


def _normalize(t: str) -> str:
    """归一化用于命中校验：去全部空白。"""
    return "".join(t.split())

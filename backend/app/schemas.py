"""Pydantic 模型：API 的请求/响应数据结构。"""
import json
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class MaterialOut(BaseModel):
    """教材元数据的对外表示（列表与上传结果共用）。"""

    model_config = ConfigDict(from_attributes=True)

    id: int
    original_name: str
    # 展示名（AI 提取的书名或用户重命名后的名称）；为空时前端回落 original_name
    display_name: str = ""
    size: int
    content_type: str
    extension: str
    created_at: datetime
    # 解析状态：pending / processing / done / failed / skipped
    parse_status: str
    # 解析失败时的错误信息（成功时为空字符串）
    parse_error: str
    # 分块解析进度（如 "3/11"），非分块解析或已完成时为空
    parse_progress: str = ""
    # 解析结果：章节/知识点的 JSON 树根节点（{title, children}）；未解析时为 null
    knowledge_tree: Any = None

    @field_validator("knowledge_tree", mode="before")
    @classmethod
    def _parse_knowledge_tree(cls, v: Any) -> Any:
        """数据库里存的是 JSON 字符串，对外转换成对象。"""
        if v is None or v == "":
            return None
        if isinstance(v, dict):
            return v
        try:
            return json.loads(v)
        except (json.JSONDecodeError, TypeError):
            return None


# ---- 知识点讲解 / 多轮追问 ----


class ChatTurn(BaseModel):
    """前端传给后端的一轮对话（历史），role 只允许 user / assistant。"""

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class TutorRequest(BaseModel):
    """请求 AI 讲解某个知识点。

    - 首次讲解：history 为空。
    - 追问：history 带上之前的全部问答，new_message 为这次的问题。
    """

    node_title: str = Field(min_length=1, max_length=255, description="被讲解的知识点标题")
    study_mode: str = Field(default="self", pattern="^(self|tutor)$", description="回答模式")
    new_message: str = Field(
        default="",
        max_length=4000,
        description="本轮用户的新问题；首次讲解可留空，后端用默认讲解指令",
    )
    history: list[ChatTurn] = Field(
        default_factory=list,
        description="此前全部对话（按时间顺序），后端无状态，靠它重建上下文",
    )


class TutorReply(BaseModel):
    """后端返回的讲解结果。"""

    answer: str
    round: int


class ChatMessageOut(BaseModel):
    """一条已持久化的问答记录。"""

    model_config = ConfigDict(from_attributes=True)

    id: int
    node_title: str
    role: str
    content: str
    round: int
    created_at: datetime


# ---- 知识点测评（选择题） ----


class QuizOption(BaseModel):
    """一个选项：label 为 A/B/C/D，text 为选项内容。"""

    label: str
    text: str


class QuizQuestion(BaseModel):
    """一道选择题（不含答案；判分结果用 QuestionResult，答案在那里给出）。"""

    index: int
    question: str
    options: list[QuizOption]


class QuizGenerateRequest(BaseModel):
    """生成测评题请求：定位到某教材的某节点。"""

    node_title: str = Field(min_length=1, max_length=255)


class QuizGenerateReply(BaseModel):
    """生成结果：attempt_id + 3 道题（不含答案）。"""

    attempt_id: int
    questions: list[QuizQuestion]


class QuizSubmitRequest(BaseModel):
    """提交作答：按 attempt_id 定位题目快照，后端判分 + 记错题。"""

    attempt_id: int
    # 用户每题的选项字母，按题号顺序，如 ["A","C","B"]
    answers: list[str] = Field(min_length=1, max_length=10)


class QuestionResult(BaseModel):
    """单题判分结果。"""

    index: int
    question: str
    options: list[QuizOption]
    user_option: str
    correct_option: str
    correct: bool
    explanation: str


class QuizSubmitReply(BaseModel):
    """评分结果：得分、逐题解析，错题已写入错题本。"""

    attempt_id: int
    score: int
    total: int
    wrong_count: int
    results: list[QuestionResult]


class WrongQuestionOut(BaseModel):
    """错题本记录。"""

    model_config = ConfigDict(from_attributes=True)

    id: int
    material_id: int
    # 来源教材名（冗余输出，供前端筛选下拉直接显示）
    material_name: str = ""
    node_title: str
    question: str
    options: list[QuizOption]
    correct_option: str
    user_option: str
    explanation: str
    created_at: datetime

    @field_validator("options", mode="before")
    @classmethod
    def _parse_options(cls, v: Any) -> Any:
        """数据库里存的是 JSON 字符串，对外转成对象数组。"""
        if isinstance(v, str):
            try:
                return json.loads(v)
            except (json.JSONDecodeError, TypeError):
                return []
        return v


# ---- 学习计划 ----


class MaterialRenameRequest(BaseModel):
    """重命名教材。"""

    display_name: str = Field(min_length=1, max_length=255)


class PlanGenerateRequest(BaseModel):
    """生成学习计划请求（含定制参数）。"""

    material_id: int
    # 可选：期望的阶段天数（AI 会参考）
    duration_days: int = Field(default=3, ge=1, le=14)
    # 每天学习时长（分钟），任务量按它分配
    daily_minutes: int = Field(default=30, ge=10, le=180)
    # 学习偏好：weak_first（优先补弱项）| progress_first（优先赶进度）
    preference: str = Field(default="weak_first", pattern="^(weak_first|progress_first)$")


class PlanTaskOut(BaseModel):
    """一条学习任务。"""

    model_config = ConfigDict(from_attributes=True)

    id: int
    day: int
    task_type: str
    title: str
    payload: Any = None
    done: bool
    done_at: datetime | None = None

    @field_validator("payload", mode="before")
    @classmethod
    def _parse_payload(cls, v: Any) -> Any:
        """数据库里存的是 JSON 字符串，对外转成对象。"""
        if isinstance(v, str):
            try:
                return json.loads(v)
            except (json.JSONDecodeError, TypeError):
                return {}
        return v


class PlanOut(BaseModel):
    """一份学习计划（含全部任务）。"""

    model_config = ConfigDict(from_attributes=True)

    id: int
    material_id: int
    title: str
    advice: str
    duration_days: int
    status: str
    created_at: datetime
    tasks: list[PlanTaskOut] = []


class PlanGenerateReply(BaseModel):
    """生成结果。"""

    plan: PlanOut


# ---- 闪卡 ----


class Flashcard(BaseModel):
    """一张闪卡：一问一答。"""

    question: str
    answer: str


class FlashcardGenerateRequest(BaseModel):
    """生成闪卡请求：定位到某教材的某节点。"""

    node_title: str = Field(min_length=1, max_length=255)


class FlashcardGenerateReply(BaseModel):
    """生成结果：3 张闪卡 + 可导出的 Markdown 文本。"""

    node_title: str
    cards: list[Flashcard]
    markdown: str


# ---- 打字答题（文字测评） ----


class TypedQuestion(BaseModel):
    """一道情境题（不含参考答案）。"""

    index: int
    question: str


class TypedGenerateRequest(BaseModel):
    """生成文字测评请求。"""

    node_title: str = Field(min_length=1, max_length=255)


class TypedGenerateReply(BaseModel):
    """生成结果：attempt_id + 题目（只有题干）。"""

    attempt_id: int
    questions: list[TypedQuestion]


class TypedSubmitRequest(BaseModel):
    """提交文字作答。"""

    attempt_id: int
    # 学生每题的文字作答，按题号顺序
    answers: list[str] = Field(min_length=1, max_length=5)


class TypedResult(BaseModel):
    """单题 AI 判分反馈。"""

    index: int
    question: str
    student_answer: str
    ref_answer: str
    key_points: list[str]
    score: int  # 0-10
    feedback: str


class TypedSubmitReply(BaseModel):
    """文字测评判分结果。"""

    attempt_id: int
    score: int
    max_score: int
    results: list[TypedResult]

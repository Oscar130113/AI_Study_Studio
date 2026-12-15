"""ORM 模型：教材、讲解问答、错题本、测评快照、学习计划。"""
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base

# 解析状态常量
PARSE_PENDING = "pending"    # 尚未开始 / 等待解析
PARSE_PROCESSING = "processing"  # 正在调用 DeepSeek 解析
PARSE_DONE = "done"          # 解析成功
PARSE_FAILED = "failed"      # 解析失败（错误信息见 parse_error）
PARSE_SKIPPED = "skipped"    # 文件类型不支持解析


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Material(Base):
    """一份教材的元数据；文件本体存放在磁盘 storage 目录。"""

    __tablename__ = "materials"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # 用户上传时的原始文件名
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    # 展示名：默认取 AI 提取的书名（无则回落 original_name），用户可重命名
    display_name: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    # 磁盘上生成的唯一存储文件名（避免重名覆盖）
    stored_name: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    # 文件大小（字节）
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    # MIME 类型，例如 application/pdf、image/png
    content_type: Mapped[str] = mapped_column(String(128), nullable=False)
    # 文件扩展名（小写、含点），例如 .pdf
    extension: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    # ---- 知识点解析相关 ----
    # 解析状态：pending / processing / done / failed / skipped
    parse_status: Mapped[str] = mapped_column(
        String(16), default=PARSE_PENDING, nullable=False
    )
    # 解析结果的 JSON 树（原始字符串），失败或未解析时为空字符串
    knowledge_tree: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # 解析失败时的错误信息
    parse_error: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # 分块解析进度（如 "3/11"）；单次解析为空字符串
    parse_progress: Mapped[str] = mapped_column(String(16), default="", nullable=False)


class ChatMessage(Base):
    """一次讲解/追问的问答记录，用于回看学习历史。

    每轮（一次讲解或一次追问）存两条：一条 role=user（问题），
    一条 role=assistant（AI 回答）。两者共享同一个 round（同一轮）。
    """

    __tablename__ = "chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # 所属教材（级联删除：删教材时一并删除其问答记录）
    material_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("materials.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # 节点标题（知识点/章节名），用于区分是围绕哪个知识点展开
    node_title: Mapped[str] = mapped_column(String(255), nullable=False)
    # 角色：user（提问/首次讲解请求）或 assistant（AI 回答）
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    # 消息正文
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # 轮次号：一次讲解及其后续追问属于同一轮，从 1 开始递增
    round: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class QuizAttempt(Base):
    """一次测评的完整快照：题目 + 答案 + 解析（答案不下发前端）。

    提交作答时按 attempt_id 回查判分；删教材时级联清理。
    """

    __tablename__ = "quiz_attempts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    material_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("materials.id", ondelete="CASCADE"), index=True, nullable=False
    )
    node_title: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    # 完整题目 JSON 数组：[{question, options:[{label,text}], answer, explanation}]
    questions_json: Mapped[str] = mapped_column(Text, nullable=False)
    # 作答状态：pending（已生成未作答）/ submitted（已判分）
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    # 判分后回填：得分/总题数
    score: Mapped[int] = mapped_column(Integer, default=-1, nullable=False)
    total: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class WrongQuestion(Base):
    """错题本：答错的选择题记录（判分后入库）。

    完整保存题目与四个选项，便于以后直接复习，无需重新生成。
    """

    __tablename__ = "wrong_questions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    material_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("materials.id", ondelete="CASCADE"), index=True, nullable=False
    )
    node_title: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    # 题目完整快照
    question: Mapped[str] = mapped_column(Text, nullable=False)
    options: Mapped[str] = mapped_column(Text, nullable=False)  # JSON 数组字符串
    correct_option: Mapped[str] = mapped_column(String(8), nullable=False)  # A/B/C/D
    user_option: Mapped[str] = mapped_column(String(8), nullable=False)  # 用户错选
    # DeepSeek 给出的题目解析
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class TypedAttempt(Base):
    """一次打字答题（情境题）的快照：AI 出题 + 参考答案，学生文字作答。

    与 QuizAttempt（选择题）分开建表：题目结构不同（无选项、有参考答案），
    判分走 AI 比对而非字母匹配。删教材时级联清理。
    """

    __tablename__ = "typed_attempts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    material_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("materials.id", ondelete="CASCADE"), index=True, nullable=False
    )
    node_title: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    # 完整题目 JSON：[{question, ref_answer, key_points: [..]}]
    questions_json: Mapped[str] = mapped_column(Text, nullable=False)
    # 作答状态：pending（已生成未作答）/ graded（已判分）
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    # 判分后回填：总分（各题 0-10 分求和）/ 总题数；学生答案存 answers_json
    score: Mapped[int] = mapped_column(Integer, default=-1, nullable=False)
    total: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    answers_json: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class UserSettings(Base):
    """单用户设置（当前为单机单用户，取 id=1 的行）。

    简易设置面向学生（称呼/性格/语速/学科），高级设置面向高级用户
    （模型/参数/TTS 引擎/JSON 容错）。JSON 存储，键可扩展。
    """

    __tablename__ = "user_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # 单用户占位：全部设置存在 id=1 行的 settings JSON 里
    settings_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class StudyPlan(Base):
    """一份阶段学习计划：AI 基于知识树与错题本生成。

    含若干 StudyTask；一份计划对应一个阶段（如“3 天复习”）。
    """

    __tablename__ = "study_plans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    # 计划覆盖的教材（当前一次只针对一本教材生成；0 表示跨教材综合计划）
    material_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("materials.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    # AI 给出的整体学习建议（一段话）
    advice: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # AI 建议的阶段时长（天）
    duration_days: Mapped[int] = mapped_column(Integer, default=3, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)  # active/archived
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    # 计划下的任务（删计划级联删任务）
    tasks: Mapped[list["StudyTask"]] = relationship(
        back_populates="plan",
        cascade="all, delete-orphan",
        order_by="StudyTask.day, StudyTask.id",
    )


class StudyTask(Base):
    """学习计划里的一条任务：可打卡。

    task_type: review（复习知识点）/ redo_wrong（重做错题）/ quiz（做一组测评）
    payload: JSON 字符串，存任务相关数据（如节点标题、错题数量）。
    """

    __tablename__ = "study_tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    plan_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("study_plans.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # 第几天的任务（从 1 开始）
    day: Mapped[int] = mapped_column(Integer, nullable=False)
    task_type: Mapped[str] = mapped_column(String(16), nullable=False)
    # 任务显示文案（AI 生成，如“复习 1.1 有理数 + 数轴”）
    title: Mapped[str] = mapped_column(Text, nullable=False)
    # 任务关联数据（JSON：{"node_title": ..., "wrong_count": N} 等）
    payload: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    done: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 打卡时间（未打卡为 null）
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    # 反向关联：任务所属的计划
    plan: Mapped["StudyPlan"] = relationship(back_populates="tasks")

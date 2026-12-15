"""FastAPI 应用入口。

职责：
- 组装路由、中间件
- 启动时建表、创建存储目录
- 提供健康检查接口（供前端/运维探活）
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text

from .config import CORS_ORIGINS, STORAGE_DIR
from .database import Base, engine
from .routers import companion, global_chat, materials, plan, quiz, search, settings, tts, tts_studio, tts_sync

# 首次启动时建表（生产环境建议改用 Alembic 迁移）
Base.metadata.create_all(bind=engine)


def _ensure_columns() -> None:
    """轻量列迁移：给旧表补新增列（SQLite 不支持 create_all 增列）。"""
    with engine.begin() as conn:
        insp = inspect(engine)
        cols = {c["name"] for c in insp.get_columns("materials")}
        if "parse_progress" not in cols:
            conn.execute(
                text("ALTER TABLE materials ADD COLUMN parse_progress VARCHAR(16) NOT NULL DEFAULT ''")
            )
        if "display_name" not in cols:
            conn.execute(
                text("ALTER TABLE materials ADD COLUMN display_name VARCHAR(255) NOT NULL DEFAULT ''")
            )


_ensure_columns()

# 确保存储目录存在
STORAGE_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="AI 学习系统 API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(materials.router)
app.include_router(quiz.router)
app.include_router(plan.router)
app.include_router(tts.router)
app.include_router(search.router)
app.include_router(global_chat.router)
app.include_router(tts_sync.router)
app.include_router(companion.router)
app.include_router(tts_studio.router)
app.include_router(settings.router)


@app.get("/api/health", tags=["health"])
def health():
    """健康检查，前端加载时可用于确认后端是否就绪。"""
    return {"status": "ok"}

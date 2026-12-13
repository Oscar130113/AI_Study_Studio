"""FastAPI 应用入口。

职责：
- 组装路由、中间件
- 启动时建表、创建存储目录
- 提供健康检查接口（供前端/运维探活）
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import CORS_ORIGINS, STORAGE_DIR
from .database import Base, engine
from .routers import materials, plan, quiz

# 首次启动时建表（生产环境建议改用 Alembic 迁移）
Base.metadata.create_all(bind=engine)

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


@app.get("/api/health", tags=["health"])
def health():
    """健康检查，前端加载时可用于确认后端是否就绪。"""
    return {"status": "ok"}

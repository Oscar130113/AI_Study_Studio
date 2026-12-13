"""应用配置。

所有可调项集中在这里，后续换部署环境（如生产服务器、对象存储）只改这一处。

支持 backend/.env 文件（KEY=VALUE 每行一条），启动时自动加载；
环境变量优先于 .env（已 export 的值不会被覆盖）。
"""
import os
from pathlib import Path

# backend/ 目录（本文件在 backend/app/ 下，向上两级）
BASE_DIR = Path(__file__).resolve().parent.parent

# ---- 轻量 .env 加载（无第三方依赖） ----
def _load_dotenv() -> None:
    env_file = BASE_DIR / ".env"
    if not env_file.is_file():
        return
    for raw in env_file.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        # 已存在的环境变量优先，不被 .env 覆盖
        if key and key not in os.environ:
            os.environ[key] = value

_load_dotenv()

# 教材文件的物理存储目录
STORAGE_DIR = BASE_DIR / "storage"

# Obsidian 文件库根目录（解析完成后在此生成 Markdown 文件库）
VAULT_DIR = BASE_DIR.parent / "vault"

# SQLite 数据库文件路径
DATABASE_URL = f"sqlite:///{BASE_DIR / 'app.db'}"

# 允许跨域访问的前端源（本地开发时 Vite 默认端口）
CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]

# 允许上传的文件扩展名（小写），用于后端校验
ALLOWED_EXTENSIONS = {
    ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx",
    ".txt", ".md", ".csv", ".png", ".jpg", ".jpeg", ".gif", ".webp",
}

# 单文件大小上限（字节），默认 50 MB
MAX_UPLOAD_SIZE = 50 * 1024 * 1024

# ---------------------------------------------------------------------------
# DeepSeek 解析配置（从环境变量读取）
# ---------------------------------------------------------------------------
# 必填：用于调用 DeepSeek API 的密钥。未设置时上传照常，解析会报错提示。
DEEPSEEK_API_KEY = os.getenv("DEEPSEEK_API_KEY", "")
DEEPSEEK_BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
DEEPSEEK_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-chat")

# 可送 DeepSeek 做“章节/知识点”提取的扩展名（小写、含点）
# .txt/.md 直接解码；.pdf 用 pdfplumber；.docx 用 python-docx
# 旧版二进制 .doc 不支持（需转存为 .docx），保持 skipped
PARSEABLE_EXTENSIONS = {".txt", ".md", ".pdf", ".docx"}

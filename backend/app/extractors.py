"""从不同格式的教材文件中提取纯文本。

支持：
- .txt / .md：直接按编码解码；
- .pdf：pdfplumber 逐页抽取文本层；
- .docx：python-docx 抽取段落与表格文本。

PDF/Word 解析库按需延迟导入：即使某环境未安装这些可选库，
纯文本（.txt/.md）解析也不受影响。
"""
from __future__ import annotations

from pathlib import Path

from . import models
from .config import STORAGE_DIR

# 单个文件提取出的最大字符数（安全上限，防止极端大文件拖垮内存/下游）
_HARD_LIMIT = 200_000


class ExtractionError(RuntimeError):
    """文本提取失败时抛出，message 为面向用户的说明。"""


def _read_text_file(path: Path) -> str:
    """解码纯文本文件（.txt / .md），utf-8 优先，失败回退 gbk。"""
    raw = path.read_bytes()
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("gbk", errors="ignore")


def _extract_pdf(path: Path) -> str:
    """用 pdfplumber 抽取 PDF 每页文本层。"""
    try:
        import pdfplumber
    except ImportError as exc:  # pragma: no cover - 依赖已写入 requirements
        raise ExtractionError("未安装 pdfplumber，无法解析 PDF") from exc

    try:
        with pdfplumber.open(path) as pdf:
            pages = [page.extract_text() or "" for page in pdf.pages]
    except Exception as exc:  # noqa: BLE001 - pdfplumber 对损坏/加密文件抛多种异常
        raise ExtractionError(f"无法读取 PDF 文件：{exc}") from exc

    text = "\n".join(pages).strip()
    if not text:
        raise ExtractionError("未能从 PDF 提取到文本（可能是扫描件或加密文件）")
    return text


def _extract_docx(path: Path) -> str:
    """用 python-docx 抽取 Word 文档的段落与表格文本。"""
    try:
        import docx
    except ImportError as exc:  # pragma: no cover - 依赖已写入 requirements
        raise ExtractionError("未安装 python-docx，无法解析 Word 文档") from exc

    try:
        document = docx.Document(str(path))
    except Exception as exc:  # noqa: BLE001 - python-docx 对损坏文件抛多种异常
        raise ExtractionError(f"无法读取 Word 文档：{exc}") from exc

    parts: list[str] = [p.text for p in document.paragraphs]

    # 表格内容也纳入正文（教材中的表格往往含关键知识点）
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells]
            parts.append(" | ".join(cells))

    text = "\n".join(parts).strip()
    if not text:
        raise ExtractionError("未能从 Word 文档提取到文本")
    return text


def extract_text(material: models.Material) -> str:
    """按文件扩展名分派到对应的提取器，返回完整纯文本。

    不再做 3 万字截断——长文本的分块处理由 parser.py 的
    分块解析策略负责。这里只保留一个 20 万字符的硬上限，
    防御性截断极端大文件（超过 100 页书才会触到）。

    抛错：
        ExtractionError: 提取失败或文档无可提取文本。
    """
    path = STORAGE_DIR / material.stored_name
    ext = material.extension

    if ext in {".txt", ".md"}:
        text = _read_text_file(path)
    elif ext == ".pdf":
        text = _extract_pdf(path)
    elif ext == ".docx":
        text = _extract_docx(path)
    else:
        raise ExtractionError(f"不支持解析的文件类型：{ext}")

    if len(text) > _HARD_LIMIT:
        text = text[:_HARD_LIMIT]
    return text


def extract_pdf_pages(material: models.Material) -> list[str]:
    """提取 PDF 的逐页文本（用于节点→页码映射）。

    非 PDF 材料返回空列表。
    """
    if material.extension != ".pdf":
        return []
    path = STORAGE_DIR / material.stored_name
    try:
        import pdfplumber
    except ImportError as exc:
        raise ExtractionError("未安装 pdfplumber，无法定位页码") from exc
    try:
        with pdfplumber.open(path) as pdf:
            return [page.extract_text() or "" for page in pdf.pages]
    except Exception as exc:  # noqa: BLE001
        raise ExtractionError(f"无法读取 PDF 文件：{exc}") from exc

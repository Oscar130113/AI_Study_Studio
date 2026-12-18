"""教材相关 REST 接口。

后端只负责提供纯 REST API，不包含任何前端/展示逻辑，
前端（或未来的移动端）通过 HTTP 与这些接口通信。
"""
import threading
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import (
    ALLOWED_EXTENSIONS,
    MAX_UPLOAD_SIZE,
    PARSEABLE_EXTENSIONS,
    STORAGE_DIR,
)
from ..database import get_db
from ..deepseek_client import DeepSeekError
from ..models import PARSE_FAILED, PARSE_PENDING, PARSE_SKIPPED, Material
from ..schemas import ChatMessageOut, MaterialOut, MaterialRenameRequest, TutorReply, TutorRequest

router = APIRouter(prefix="/api/materials", tags=["materials"])

# 读取文件时使用的分块大小（1 MB）
_CHUNK_SIZE = 1024 * 1024


@router.get("", response_model=list[MaterialOut])
def list_materials(db: Session = Depends(get_db)):
    """返回全部教材元数据，按上传时间倒序。"""
    stmt = select(Material).order_by(Material.created_at.desc(), Material.id.desc())
    return db.scalars(stmt).all()


@router.post("", response_model=MaterialOut, status_code=201)
def upload_material(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """接收一个教材文件，保存到磁盘并在数据库记录元数据。"""
    original_name = file.filename or "unnamed"
    extension = Path(original_name).suffix.lower()

    if extension not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件类型：{extension or '(无扩展名)'}",
        )

    # 生成唯一存储文件名，避免同名覆盖与路径注入
    stored_name = f"{uuid.uuid4().hex}{extension}"
    dest = STORAGE_DIR / stored_name

    # 边写边限制大小，防止超出 MAX_UPLOAD_SIZE 的文件占满磁盘
    size = 0
    try:
        with dest.open("wb") as out:
            while chunk := file.file.read(_CHUNK_SIZE):
                size += len(chunk)
                if size > MAX_UPLOAD_SIZE:
                    raise HTTPException(
                        status_code=413,
                        detail=f"文件超过大小上限 {MAX_UPLOAD_SIZE // (1024 * 1024)} MB",
                    )
                out.write(chunk)
    except Exception:
        # 任何失败都清理已写入的部分文件，避免残留
        dest.unlink(missing_ok=True)
        raise
    finally:
        file.file.close()

    # 仅纯文本可送 DeepSeek 解析；其余类型标记为 skipped，不阻塞上传
    parse_status = PARSE_PENDING if extension in PARSEABLE_EXTENSIONS else PARSE_SKIPPED

    material = Material(
        original_name=original_name,
        stored_name=stored_name,
        size=size,
        content_type=file.content_type or "application/octet-stream",
        extension=extension,
        parse_status=parse_status,
    )
    db.add(material)
    db.commit()
    db.refresh(material)

    # 文本教材：后台线程解析，上传请求立即返回
    if parse_status == PARSE_PENDING:
        from ..parser import parse_material

        threading.Thread(
            target=parse_material,
            args=(material.id,),
            daemon=True,
        ).start()

    return material


@router.get("/{material_id}", response_model=MaterialOut)
def get_material(material_id: int, db: Session = Depends(get_db)):
    """返回单条教材元数据（含解析状态与知识点树）。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    return material


@router.post("/{material_id}/parse", response_model=MaterialOut, status_code=202)
def trigger_parse(material_id: int, db: Session = Depends(get_db)):
    """手动触发（或重试）解析。适用于解析失败后重试、或后续支持的新类型。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")

    if material.extension not in PARSEABLE_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"该文件类型（{material.extension}）暂不支持解析",
        )

    from ..parser import parse_material

    material.parse_status = PARSE_PENDING
    material.parse_error = ""
    db.commit()
    db.refresh(material)

    threading.Thread(target=parse_material, args=(material.id,), daemon=True).start()
    return material


@router.get("/{material_id}/download")
def download_material(material_id: int, db: Session = Depends(get_db)):
    """下载教材原始文件（以原始文件名返回给浏览器）。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")

    path = STORAGE_DIR / material.stored_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="文件已丢失")

    return FileResponse(
        path,
        media_type=material.content_type,
        filename=material.original_name,
    )


@router.delete("/{material_id}", status_code=204)
def delete_material(material_id: int, db: Session = Depends(get_db)):
    """删除教材（同时删除磁盘文件、Obsidian 文件库与数据库记录）。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")

    (STORAGE_DIR / material.stored_name).unlink(missing_ok=True)

    # 清理对应的 Obsidian 文件库（若已生成）
    try:
        from ..obsidian import remove_vault

        remove_vault(material.original_name)
    except Exception:
        pass

    db.delete(material)
    db.commit()


@router.post("/{material_id}/tutor", response_model=TutorReply)
def tutor(material_id: int, req: TutorRequest, db: Session = Depends(get_db)):
    """对某个知识点进行讲解，或追问。

    后端无状态：前端把完整对话历史（history）传回，本端点据此重建上下文。
    每轮问答会落库到 chat_messages 表，供历史回看。
    """
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")

    from ..tutor import tutor_explain

    history = [t.model_dump() for t in req.history]
    try:
        answer, round_no = tutor_explain(material_id, req.node_title, req.new_message, history, study_mode=req.study_mode)
    except DeepSeekError as exc:
        # 调用 AI 失败：502，让前端能区分“服务不可用”与“教材不存在”
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return TutorReply(answer=answer, round=round_no)


@router.get("/{material_id}/chat-history", response_model=list[ChatMessageOut])
def chat_history(material_id: int, node_title: str | None = None, db: Session = Depends(get_db)):
    """查询某教材的问答历史；可选 node_title 过滤到某个知识点。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")

    from ..tutor import list_chat_history

    return list_chat_history(material_id, node_title)


@router.patch("/{material_id}/name")
def rename_material(material_id: int, req: MaterialRenameRequest, db: Session = Depends(get_db)):
    """用户重命名教材（更新展示名）。"""
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    material.display_name = req.display_name.strip()
    db.commit()
    return {"id": material.id, "display_name": material.display_name}


@router.post("/{material_id}/page-map")
def backfill_page_map(material_id: int, db: Session = Depends(get_db)):
    """为已解析的教材补算节点→页码映射（幂等，仅 PDF 有意义）。"""
    import json as _json

    from ..extractors import ExtractionError, extract_pdf_pages
    from ..page_map import annotate_page_numbers

    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    if not material.knowledge_tree:
        raise HTTPException(status_code=400, detail="教材尚未解析")
    try:
        tree = _json.loads(material.knowledge_tree)
    except (_json.JSONDecodeError, TypeError):
        raise HTTPException(status_code=400, detail="知识树数据损坏") from None

    try:
        pages = extract_pdf_pages(material)
    except ExtractionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    hits = annotate_page_numbers(tree, pages)
    if hits:
        material.knowledge_tree = _json.dumps(tree, ensure_ascii=False)
        db.commit()
    return {"annotated": hits, "pages": len(pages), "total_nodes": _count_nodes(tree)}


def _count_nodes(node) -> int:
    return 1 + sum(_count_nodes(c) for c in node.get("children") or [])

"""知识点测评 REST 接口。

- POST /api/materials/{id}/quiz        生成 3 道选择题（返回 attempt_id，不含答案）
- POST /api/materials/{id}/quiz/submit 提交作答（判分 + 错题入库）
- GET  /api/materials/{id}/wrong-questions 查询该教材的错题本
- GET  /api/wrong-questions            查询全部错题本
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deepseek_client import DeepSeekError
from ..models import Material
from ..schemas import (
    QuizGenerateReply,
    QuizGenerateRequest,
    QuizSubmitReply,
    QuizSubmitRequest,
    WrongQuestionOut,
)
from ..quiz import generate_quiz, list_wrong_questions, submit_quiz

router = APIRouter(prefix="/api", tags=["quiz"])


def _ensure_material(db: Session, material_id: int) -> Material:
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    return material


@router.post("/materials/{material_id}/quiz", response_model=QuizGenerateReply)
def generate(material_id: int, req: QuizGenerateRequest, db: Session = Depends(get_db)):
    """生成围绕某知识点的 3 道选择题（答案不下发）。"""
    _ensure_material(db, material_id)
    try:
        attempt_id, questions = generate_quiz(material_id, req.node_title)
    except DeepSeekError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return QuizGenerateReply(attempt_id=attempt_id, questions=questions)


@router.post("/materials/{material_id}/quiz/submit", response_model=QuizSubmitReply)
def submit(material_id: int, req: QuizSubmitRequest, db: Session = Depends(get_db)):
    """提交作答：后端按快照判分，错题写入错题本。"""
    _ensure_material(db, material_id)
    try:
        return submit_quiz(material_id, req.attempt_id, req.answers)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/materials/{material_id}/wrong-questions", response_model=list[WrongQuestionOut])
def wrong_questions_of_material(material_id: int, db: Session = Depends(get_db)):
    """查询某教材的错题本（时间倒序）。"""
    _ensure_material(db, material_id)
    return list_wrong_questions(material_id)


@router.get("/wrong-questions", response_model=list[WrongQuestionOut])
def all_wrong_questions(db: Session = Depends(get_db)):
    """查询全部错题本（时间倒序）。"""
    return list_wrong_questions(None)

"""知识点测评 REST 接口。

- POST /api/materials/{id}/quiz        生成 3 道选择题（返回 attempt_id，不含答案）
- POST /api/materials/{id}/quiz/submit 提交作答（判分 + 错题入库）
- GET  /api/materials/{id}/wrong-questions 查询该教材的错题本
- GET  /api/wrong-questions            查询全部错题本
- POST /api/materials/{id}/flashcards  生成 3 张闪卡（含 Markdown 导出文本）
- POST /api/materials/{id}/typed-quiz        生成 2 道情境题（打字答题）
- POST /api/materials/{id}/typed-quiz/grade  提交文字作答（AI 判分）
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deepseek_client import DeepSeekError
from ..models import Material
from ..schemas import (
    FlashcardGenerateReply,
    FlashcardGenerateRequest,
    QuizGenerateReply,
    QuizGenerateRequest,
    QuizSubmitReply,
    QuizSubmitRequest,
    TypedGenerateReply,
    TypedGenerateRequest,
    TypedSubmitReply,
    TypedSubmitRequest,
    WrongQuestionOut,
)
from ..flashcards import export_flashcards_md, generate_flashcards
from ..quiz import generate_quiz, list_wrong_questions, submit_quiz
from ..typed_quiz import generate_typed_quiz, grade_typed_quiz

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


@router.post("/materials/{material_id}/flashcards", response_model=FlashcardGenerateReply)
def flashcards(material_id: int, req: FlashcardGenerateRequest, db: Session = Depends(get_db)):
    """生成 3 张围绕某知识点的复习闪卡（含导出 Markdown）。"""
    _ensure_material(db, material_id)
    try:
        cards = generate_flashcards(material_id, req.node_title)
    except DeepSeekError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    material = _ensure_material(db, material_id)
    md = export_flashcards_md(req.node_title, material.original_name, cards)
    return FlashcardGenerateReply(node_title=req.node_title, cards=cards, markdown=md)


@router.post("/materials/{material_id}/typed-quiz", response_model=TypedGenerateReply)
def typed_quiz_generate(material_id: int, req: TypedGenerateRequest, db: Session = Depends(get_db)):
    """生成 2 道情境题（打字答题，参考答案不下发）。"""
    _ensure_material(db, material_id)
    try:
        attempt_id, questions = generate_typed_quiz(material_id, req.node_title)
    except DeepSeekError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return TypedGenerateReply(attempt_id=attempt_id, questions=questions)


@router.post("/materials/{material_id}/typed-quiz/grade", response_model=TypedSubmitReply)
def typed_quiz_grade(material_id: int, req: TypedSubmitRequest, db: Session = Depends(get_db)):
    """提交文字作答：AI 按快照判分并给引导性反馈。"""
    _ensure_material(db, material_id)
    try:
        return grade_typed_quiz(material_id, req.attempt_id, req.answers)
    except DeepSeekError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

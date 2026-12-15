"""学习计划 REST 接口。

- POST /api/materials/{id}/plan            生成学习计划（旧 active 自动归档）
- GET  /api/materials/{id}/plan            查询当前生效的计划（无则 404）
- GET  /api/materials/{id}/plans           查询全部计划（含归档历史）
- PATCH /api/plan-tasks/{task_id}          打卡/取消打卡一条任务
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..deepseek_client import DeepSeekError
from ..models import Material
from ..schemas import PlanGenerateReply, PlanGenerateRequest, PlanOut, PlanTaskOut
from ..plan import generate_plan, get_active_plan, list_plans, toggle_task

router = APIRouter(prefix="/api", tags=["plan"])


def _ensure_material(db: Session, material_id: int) -> Material:
    material = db.get(Material, material_id)
    if material is None:
        raise HTTPException(status_code=404, detail="教材不存在")
    return material


class TaskToggleRequest(BaseModel):
    """打卡请求体。"""

    done: bool


@router.post("/materials/{material_id}/plan", response_model=PlanGenerateReply)
def create_plan(material_id: int, req: PlanGenerateRequest, db: Session = Depends(get_db)):
    """生成学习计划（耗时：调一次 DeepSeek，前端需等待）。"""
    _ensure_material(db, material_id)
    try:
        plan = generate_plan(
        material_id,
        req.duration_days,
        daily_minutes=req.daily_minutes,
        preference=req.preference,
    )
    except DeepSeekError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return PlanGenerateReply(plan=PlanOut.model_validate(plan))


@router.get("/materials/{material_id}/plan", response_model=PlanOut)
def active_plan(material_id: int, db: Session = Depends(get_db)):
    """查询当前生效的学习计划；没有时返回 404（前端据此显示空态）。"""
    _ensure_material(db, material_id)
    plan = get_active_plan(material_id)
    if plan is None:
        raise HTTPException(status_code=404, detail="暂无学习计划")
    return PlanOut.model_validate(plan)


@router.get("/materials/{material_id}/plans", response_model=list[PlanOut])
def all_plans(material_id: int, db: Session = Depends(get_db)):
    """查询全部学习计划（含归档）。"""
    _ensure_material(db, material_id)
    return [PlanOut.model_validate(p) for p in list_plans(material_id)]


@router.patch("/plan-tasks/{task_id}", response_model=PlanTaskOut)
def check_task(task_id: int, req: TaskToggleRequest):
    """打卡/取消打卡一条学习任务。"""
    try:
        task = toggle_task(task_id, req.done)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return PlanTaskOut.model_validate(task)

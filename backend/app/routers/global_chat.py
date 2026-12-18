"""全局问答接口。"""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..deepseek_client import DeepSeekError
from ..global_chat import global_chat

router = APIRouter(prefix="/api", tags=["global-chat"])


class GlobalChatTurn(BaseModel):
    role: str
    content: str


class GlobalChatRequest(BaseModel):
    study_mode: str = Field(default="self", pattern="^(self|tutor)$")
    new_message: str = Field(min_length=1, max_length=4000)
    history: list[GlobalChatTurn] = Field(default_factory=list, max_length=40)


@router.post("/chat/global")
def chat_global(req: GlobalChatRequest) -> dict:
    try:
        answer = global_chat(
            [{"role": t.role, "content": t.content} for t in req.history],
            req.new_message,
            study_mode=req.study_mode,
        )
    except DeepSeekError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"answer": answer}

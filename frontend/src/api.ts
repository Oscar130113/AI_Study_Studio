import type {
  ChatMessage,
  ChatTurn,
  FlashcardGenerateReply,
  Material,
  QuizGenerateReply,
  QuizSubmitReply,
  StudyPlan,
  TutorReply,
  TypedGenerateReply,
  TypedSubmitReply,
  WrongQuestion,
} from "./types";

/**
 * 所有后端通信集中在这里，前端组件不直接接触 fetch，
 * 方便以后换移动端（复用同一套接口约定）或替换请求实现。
 */
const BASE = "/api";

/** 后端未启动时，Vite 代理会返回空响应体的 500/502/503/504。 */
function offlineHint(status: number): string {
  return `无法连接后端服务（HTTP ${status}）。请确认后端已启动：cd backend && .venv/bin/uvicorn app.main:app --port 8000`;
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    // 代理层错误：响应体为空或非 JSON，通常意味着后端没跑
    let raw = "";
    try {
      raw = await res.text();
    } catch {
      // 忽略读取失败
    }

    let detail = "";
    if (raw) {
      try {
        const body = JSON.parse(raw);
        if (body?.detail) {
          detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
        }
      } catch {
        // 非 JSON 响应体
      }
    }

    // 没有可用的后端错误详情 → 判定为连接问题，而不是笼统的“请求失败”
    if (!detail) {
      detail = [500, 502, 503, 504].includes(res.status) ? offlineHint(res.status) : `请求失败（${res.status}）`;
    }
    throw new Error(detail);
  }
  // 204 无内容
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** 统一包装 fetch：网络层失败（后端未启动/断网）也给出明确提示。 */
async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error("无法连接后端服务。请确认后端已启动：cd backend && .venv/bin/uvicorn app.main:app --port 8000");
  }
}

/** 回答模式：self=自学模式（直接讲透）/ tutor=辅导模式（苏格拉底式追问）。 */
export type StudyMode = "self" | "tutor";

export function listMaterials(): Promise<Material[]> {
  return request(`${BASE}/materials`).then((r) => handle<Material[]>(r));
}

export function uploadMaterial(file: File): Promise<Material> {
  const form = new FormData();
  form.append("file", file);
  return request(`${BASE}/materials`, { method: "POST", body: form }).then((r) =>
    handle<Material>(r),
  );
}

export function getMaterial(id: number): Promise<Material> {
  return request(`${BASE}/materials/${id}`).then((r) => handle<Material>(r));
}

export function parseMaterial(id: number): Promise<Material> {
  return request(`${BASE}/materials/${id}/parse`, { method: "POST" }).then((r) =>
    handle<Material>(r),
  );
}

export function deleteMaterial(id: number): Promise<void> {
  return request(`${BASE}/materials/${id}`, { method: "DELETE" }).then((r) =>
    handle<void>(r),
  );
}

/** 拼接下载地址，供 <a download> 或 window.open 使用。 */
export function downloadUrl(id: number): string {
  return `${BASE}/materials/${id}/download`;
}

/** 请求 AI 讲解某个知识点（含多轮追问）。 */
export function tutorExplain(
  materialId: number,
  nodeTitle: string,
  newMessage: string,
  history: ChatTurn[],
  studyMode: StudyMode = "self",
): Promise<TutorReply> {
  return request(`${BASE}/materials/${materialId}/tutor`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_title: nodeTitle, new_message: newMessage, history, study_mode: studyMode }),
  }).then((r) => handle<TutorReply>(r));
}

/** 查询某教材的问答历史（可选按知识点过滤）。 */
export function chatHistory(materialId: number, nodeTitle?: string): Promise<ChatMessage[]> {
  const params = nodeTitle ? `?node_title=${encodeURIComponent(nodeTitle)}` : "";
  return request(`${BASE}/materials/${materialId}/chat-history${params}`).then((r) =>
    handle<ChatMessage[]>(r),
  );
}

/** 生成围绕某知识点的 3 道选择题（返回 attempt_id，不含答案）。 */
export function generateQuiz(materialId: number, nodeTitle: string): Promise<QuizGenerateReply> {
  return request(`${BASE}/materials/${materialId}/quiz`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_title: nodeTitle }),
  }).then((r) => handle<QuizGenerateReply>(r));
}

/** 提交测评作答，后端判分并记录错题。 */
export function submitQuiz(
  materialId: number,
  attemptId: number,
  answers: string[],
): Promise<QuizSubmitReply> {
  return request(`${BASE}/materials/${materialId}/quiz/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attempt_id: attemptId, answers }),
  }).then((r) => handle<QuizSubmitReply>(r));
}

/** 查询全部错题本（时间倒序）；按教材筛选在前端做，避免多次请求。 */
export function allWrongQuestions(): Promise<WrongQuestion[]> {
  return request(`${BASE}/wrong-questions`).then((r) => handle<WrongQuestion[]>(r));
}

// ---- 教材重命名 ----

export function renameMaterial(id: number, displayName: string): Promise<{ id: number; display_name: string }> {
  return request(`${BASE}/materials/${id}/name`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ display_name: displayName }),
  }).then((r) => handle<{ id: number; display_name: string }>(r));
}

// ---- PDF 伴读同步 TTS（真人语音 + 逐词毫秒时间戳）----

export interface TtsBoundary {
  offset_ms: number;
  duration_ms: number;
  text: string;
}

export interface TtsSyncReply {
  audio_base64: string;
  boundaries: TtsBoundary[];
  duration: number | null;
  voice: string;
  voice_label: string;
}

export function ttsSync(text: string, voice?: string): Promise<TtsSyncReply> {
  return request(`${BASE}/tts/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice }),
  }).then((r) => handle<TtsSyncReply>(r));
}

// ---- 教材伴读（AI 老师边讲边圈画）----

export interface CompanionSegment {
  /** 该段讲解对应的教材页码（范围备课时由后端给出） */
  page?: number;
  narration: string;
  keyquotes: string[];
  audio_base64?: string;
  boundaries?: TtsBoundary[];
  duration?: number | null;
}

export interface CompanionReply {
  page: number;
  voice: string;
  subject_hint: string;
  segments: CompanionSegment[];
  total_pages: number;
}

/** 按知识点范围备课的响应（跨页连续讲解）。 */
export interface CompanionScopeReply {
  node_title: string;
  page_start: number;
  page_end: number;
  total_pages: number;
  voice: string;
  subject_hint: string;
  segments: CompanionSegment[];
}

/**
 * 按知识点页码范围一次性备课（推荐）：跨页连续讲解，不再逐页生成。
 * page_start/page_end 省略时后端从知识树按 nodeTitle 查。
 */
export function companionScope(
  materialId: number,
  nodeTitle: string,
  studyMode: StudyMode = "self",
  pageStart?: number,
  pageEnd?: number,
): Promise<CompanionScopeReply> {
  return request(`${BASE}/materials/${materialId}/companion/scope`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      node_title: nodeTitle,
      study_mode: studyMode,
      ...(pageStart ? { page_start: pageStart } : {}),
      ...(pageEnd ? { page_end: pageEnd } : {}),
    }),
  }).then((r) => handle<CompanionScopeReply>(r));
}

export function companion(materialId: number, page: number, studyMode: StudyMode = "self"): Promise<CompanionReply> {
  return request(`${BASE}/materials/${materialId}/companion`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ page, study_mode: studyMode }),
  }).then((r) => handle<CompanionReply>(r));
}

// ---- 全局问答 ----

export function globalChat(
  newMessage: string,
  history: { role: "user" | "assistant"; content: string }[],
  studyMode: StudyMode = "self",
): Promise<{ answer: string }> {
  return request(`${BASE}/chat/global`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ new_message: newMessage, history, study_mode: studyMode }),
  }).then((r) => handle<{ answer: string }>(r));
}

// ---- 学习计划 ----

/** 生成学习计划（调 DeepSeek，耗时较长）。 */
export function generatePlan(
  materialId: number,
  durationDays: number,
  dailyMinutes: number = 30,
  preference: "weak_first" | "progress_first" = "weak_first",
): Promise<{ plan: StudyPlan }> {
  return request(`${BASE}/materials/${materialId}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      material_id: materialId,
      duration_days: durationDays,
      daily_minutes: dailyMinutes,
      preference,
    }),
  }).then((r) => handle<{ plan: StudyPlan }>(r));
}

/** 查询当前生效的学习计划；无计划时后端返回 404，这里转成 null。 */
export async function getActivePlan(materialId: number): Promise<StudyPlan | null> {
  const res = await request(`${BASE}/materials/${materialId}/plan`);
  if (res.status === 404) return null;
  return handle<StudyPlan>(res);
}

/** 打卡/取消打卡一条任务。 */
export function togglePlanTask(taskId: number, done: boolean): Promise<StudyPlan["tasks"][number]> {
  return request(`${BASE}/plan-tasks/${taskId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ done }),
  }).then((r) => handle<StudyPlan["tasks"][number]>(r));
}

// ---- 闪卡 ----

/** 生成 3 张围绕某知识点的复习闪卡（含可导出的 Markdown）。 */
export function generateFlashcards(materialId: number, nodeTitle: string): Promise<FlashcardGenerateReply> {
  return request(`${BASE}/materials/${materialId}/flashcards`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_title: nodeTitle }),
  }).then((r) => handle<FlashcardGenerateReply>(r));
}

// ---- 打字答题（文字测评） ----

/** 生成 2 道情境题（打字答题，参考答案不下发）。 */
export function generateTypedQuiz(materialId: number, nodeTitle: string): Promise<TypedGenerateReply> {
  return request(`${BASE}/materials/${materialId}/typed-quiz`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_title: nodeTitle }),
  }).then((r) => handle<TypedGenerateReply>(r));
}

/** 提交文字作答，AI 判分并给引导性反馈。 */
export function gradeTypedQuiz(
  materialId: number,
  attemptId: number,
  answers: string[],
): Promise<TypedSubmitReply> {
  return request(`${BASE}/materials/${materialId}/typed-quiz/grade`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attempt_id: attemptId, answers }),
  }).then((r) => handle<TypedSubmitReply>(r));
}

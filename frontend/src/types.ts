/** 与后端 MaterialOut 对应的教材元数据类型。 */
export interface Material {
  id: number;
  original_name: string;
  /** 展示名：AI 提取的书名或用户重命名后的名称；空则回落 original_name。 */
  display_name: string;
  size: number;
  content_type: string;
  extension: string;
  created_at: string;
  parse_status: ParseStatus;
  parse_error: string;
  /** 分块解析进度（如 "3/11"），非分块解析或已完成时为空。 */
  parse_progress: string;
  /** 知识点树的根节点；未解析时为 null。 */
  knowledge_tree: KnowledgeNode | null;
}

/** 解析状态。 */
export type ParseStatus = "pending" | "processing" | "done" | "failed" | "skipped";

/** 知识点树的节点：叶子节点（知识点）可以没有 children。 */
export interface KnowledgeNode {
  title: string;
  /** 节点正文摘要（DeepSeek 生成），用于 Obsidian 文件正文。 */
  summary?: string;
  children?: KnowledgeNode[];
  /** 该节点在 PDF 中的起始页码（1-based，仅 PDF 教材解析后标注）。 */
  page?: number;
  /** 该知识点覆盖的结束页（由后端推算，用于跨页连续备课） */
  page_end?: number;
}

/** 一轮对话（讲解/追问）。 */
export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** 后端返回的一次讲解结果。 */
export interface TutorReply {
  answer: string;
  round: number;
}

/** 一条已持久化的问答记录。 */
export interface ChatMessage {
  id: number;
  node_title: string;
  role: "user" | "assistant";
  content: string;
  round: number;
  created_at: string;
}

// ---- 知识点测评 ----

export interface QuizOption {
  label: string;
  text: string;
}

/** 一道测评题（不含答案）。 */
export interface QuizQuestion {
  index: number;
  question: string;
  options: QuizOption[];
}

export interface QuizGenerateReply {
  attempt_id: number;
  questions: QuizQuestion[];
}

export interface QuestionResult {
  index: number;
  question: string;
  options: QuizOption[];
  user_option: string;
  correct_option: string;
  correct: boolean;
  explanation: string;
}

export interface QuizSubmitReply {
  attempt_id: number;
  score: number;
  total: number;
  wrong_count: number;
  results: QuestionResult[];
}

export interface WrongQuestion {
  id: number;
  material_id: number;
  /** 来源教材名（后端冗余输出，供筛选下拉显示）。 */
  material_name: string;
  node_title: string;
  question: string;
  options: QuizOption[];
  correct_option: string;
  user_option: string;
  explanation: string;
  created_at: string;
}

// ---- 学习计划 ----

export interface PlanTask {
  id: number;
  day: number;
  task_type: "review" | "redo_wrong" | "quiz";
  title: string;
  payload?: { node_title?: string; wrong_count?: number; est_minutes?: number };
  done: boolean;
  done_at: string | null;
}

export interface StudyPlan {
  id: number;
  material_id: number;
  title: string;
  advice: string;
  duration_days: number;
  status: "active" | "archived";
  created_at: string;
  tasks: PlanTask[];
}

// ---- 闪卡 ----

export interface Flashcard {
  question: string;
  answer: string;
}

export interface FlashcardGenerateReply {
  node_title: string;
  cards: Flashcard[];
  /** 可直接保存为 .md 的导出文本。 */
  markdown: string;
}

// ---- 打字答题（文字测评） ----

export interface TypedQuestion {
  index: number;
  question: string;
}

export interface TypedGenerateReply {
  attempt_id: number;
  questions: TypedQuestion[];
}

export interface TypedResult {
  index: number;
  question: string;
  student_answer: string;
  ref_answer: string;
  key_points: string[];
  score: number;
  feedback: string;
}

export interface TypedSubmitReply {
  attempt_id: number;
  score: number;
  max_score: number;
  results: TypedResult[];
}

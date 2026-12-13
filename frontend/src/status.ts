import type { ParseStatus } from "./types";

export const STATUS_LABEL: Record<ParseStatus, string> = {
  pending: "待解析",
  processing: "解析中…",
  done: "已解析",
  failed: "解析失败",
  skipped: "暂不支持",
};

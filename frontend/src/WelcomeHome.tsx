import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { globalChat } from "./api";
import MarkdownContent from "./MarkdownContent";
import { ModeSwitch } from "./ModeSwitch";
import { useStudyMode } from "./useStudyMode";

/** 教材展示名：优先 display_name，回落文件名。 */
export function dispName(m: { display_name?: string; original_name: string }): string {
  return (m.display_name || "").trim() || m.original_name;
}

/** 全局聊天的一条消息（localStorage 持久化，跨会话保留）。 */
interface GlobalMsg {
  role: "user" | "assistant";
  content: string;
  at: number;
}

const STORE_KEY = "global_chat_history";

function loadHistory(): GlobalMsg[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as GlobalMsg[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(msgs: GlobalMsg[]) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(msgs.slice(-40)));
  } catch {
    /* 存储满忽略 */
  }
}

/**
 * 全局聊天首页（ChatGPT 空白首页式）：
 * - 居中大标题 + 居中大输入框，问 AI 任何问题，不绑定教材；
 * - 提问后进入对话流（输入框变底部聊天栏），AI 带全局教材大纲上下文；
 * - 提到具体教材时 AI 会指路，点教材名直达专属知识库。
 */
export function WelcomeHome({
  uploading,
  hasMaterials,
  onUpload,
  startInChat = false,
}: {
  uploading: boolean;
  hasMaterials: boolean;
  onUpload: (files: FileList | null) => void;
  startInChat?: boolean;
}) {
  const navigate = useNavigate();
  const forceChat = startInChat;
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<GlobalMsg[]>(loadHistory);
  const [asking, setAsking] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const { mode, change: changeMode } = useStudyMode();
  const fileRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);
  useEffect(() => {
    if (messages.length) saveHistory(messages);
  }, [messages]);

  async function submit() {
    const q = question.trim();
    if (!q || asking) return;

    // 快捷指令直达（不耗 AI）
    if (q === "错题" || q === "复习错题") {
      navigate("/wrongbook");
      setQuestion("");
      return;
    }
    if (q === "计划" || q === "学习计划") {
      navigate("/plan");
      setQuestion("");
      return;
    }

    setQuestion("");
    const next = [...messages, { role: "user", content: q, at: Date.now() } as GlobalMsg];
    setMessages(next);
    setAsking(true);
    try {
      const reply = await globalChat(
        q,
        next.slice(-16).map((m) => ({ role: m.role, content: m.content })),
        mode,
      );
      setMessages((prev) => [...prev, { role: "assistant", content: reply.answer, at: Date.now() }]);
    } catch (e) {
      setHint(e instanceof Error ? e.message : String(e));
    } finally {
      setAsking(false);
    }
  }

  // 切换回答模式：清空流并按新模式重问最后一个问题（模式不混用）
  const onModeChange = (next: "self" | "tutor") => {
    void changeMode(next);
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (!lastUser || asking) return;
    setMessages([]);
    setHint(next === "self" ? "已切换到自学模式，重新回答中…" : "已切换到辅导模式，重新回答中…");
    setAsking(true);
    void (async () => {
      try {
        const reply = await globalChat(lastUser.content, [{ role: "user", content: lastUser.content }], next);
        setMessages([
          lastUser,
          { role: "assistant", content: reply.answer, at: Date.now() },
        ]);
      } catch (e) {
        setHint(e instanceof Error ? e.message : String(e));
      } finally {
        setAsking(false);
      }
    })();
  };

  const inChat = messages.length > 0 || asking || forceChat;
  const hour = new Date().getHours();
  const greeting = hour < 6 ? "夜深了" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";
  // 建议胶囊（DeepSeek/元宝式）：点击填入输入框或直达动作
  const suggestions: { label: string; fill: string }[] = [
    { label: "帮我复习全等三角形", fill: "帮我复习全等三角形，先讲概念再出几道题" },
    { label: "讲解勾股定理", fill: "讲解勾股定理，多举几个生活里的例子" },
    { label: "生成今日学习计划", fill: "计划" }, // 快捷指令直达 /plan
    { label: "上传一本新教材", fill: "__upload__" }, // 触发上传
  ];

  return (
    <div className={`welcome ${inChat ? "in-chat" : ""}`}>
      <div className="welcome-inner">
        {!inChat ? (
          <>
            <div className="welcome-logo" aria-hidden="true">
              学
            </div>
            <h1 className="welcome-greeting">{greeting}，想问点什么？</h1>
            <p className="welcome-sub">
              任何学科问题都可以直接问 {hasMaterials ? "，也可以传一本新教材" : ""}
            </p>
            <div className="welcome-mode-row">
              <ModeSwitch onChanged={onModeChange} />
              <span className="welcome-mode-hint">
                {mode === "self" ? "自学：直接讲透，不反问" : "辅导：一步步引导你思考"}
              </span>
            </div>
            <div className="welcome-quick">
              {suggestions.map((sg) => (
                <button
                  key={sg.label}
                  className="welcome-pill"
                  onClick={() => {
                    if (sg.fill === "__upload__") fileRef.current?.click();
                    else {
                      setQuestion(sg.fill);
                      inputRef.current?.focus();
                    }
                  }}
                >
                  {sg.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="global-chat-stream">
            {messages.map((m, i) => (
              <div key={i} className={`global-msg ${m.role}`}>
                {m.role === "assistant" && (
                  <>
                    <span className="doc-ai-avatar" aria-hidden="true">
                      学
                    </span>
                    <div className="global-msg-content md">
                      <MarkdownContent text={m.content} />
                      <div className="chat-msg-actions">
                        <button
                          className="chat-action"
                          title="复制"
                          onClick={() => void navigator.clipboard.writeText(m.content)}
                        >
                          复制
                        </button>
                      </div>
                    </div>
                  </>
                )}
                {m.role === "user" && <div className="global-msg-content">{m.content}</div>}
              </div>
            ))}
            {asking && (
              <div className="global-msg assistant">
                <span className="doc-ai-avatar" aria-hidden="true">
                  学
                </span>
                <div className="global-msg-content typing">正在思考…</div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>
        )}

        {/* 居中大输入框（对话后变底部聊天栏） */}
        <div className={`welcome-box ${inChat ? "chat-bar" : ""}`}>
          <textarea
            ref={inputRef}
            className="welcome-input"
            placeholder={
              inChat ? "继续问点什么…" : "问我任何问题，例如：帮我复习全等三角形"
            }
            rows={inChat ? 1 : 4}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <div className="welcome-box-foot">
            <span className="welcome-box-hint">
              {inChat ? "" : "回车发送 · Shift+回车换行"}
            </span>
            <div className="welcome-box-actions">
              <button
                className="btn ghost"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                title="上传教材"
              >
                {uploading ? "上传中…" : "＋ 教材"}
              </button>
              <button
                className="chat-send"
                onClick={() => void submit()}
                disabled={!question.trim() || asking || uploading}
                title="发送（回车）"
                aria-label="发送"
              >
                {asking ? "…" : "↑"}
              </button>
            </div>
          </div>
        </div>

        {hint && <p className="welcome-hint">{hint}</p>}
        {uploading && <p className="welcome-hint">正在上传并解析教材，完成后自动打开…</p>}
        {!inChat && !hasMaterials && (
          <p className="welcome-hint">还没有教材。先问问题，或点「＋ 教材」上传第一本。</p>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        multiple
        className="file-input"
        onChange={(e) => {
          onUpload(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}
export default WelcomeHome;

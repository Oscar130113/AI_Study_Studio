import { useEffect, useRef, useState } from "react";
import { FluidPill, PressButton } from "./motion/components";

/** 后端返回的设置结构与可选项。 */
interface Settings {
  nickname: string;
  persona: string;
  /** 回答模式：self=自学（直接讲透）/ tutor=辅导（苏格拉底式追问） */
  study_mode: string;
  /** 自定义指令：学习偏好（≤500 字），注入所有 AI 调用的 system */
  custom_instructions: string;
  tts_rate: number;
  subject: string;
  model: string;
  temperature: number;
  max_tokens: number;
  tts_engine: string;
  json_strictness: string;
  tts_voice: string;
  ui_theme: string;
}

interface Options {
  personas: string[];
  models: Record<string, string>;
  tts_engines: string[];
  json_strictness: string[];
  subjects: string[];
  tts_voices: Record<string, string>;
  ui_themes: Record<string, string>;
}

/** 示例指令（点击填入，用户可再改）。 */
const EXAMPLE_INSTRUCTION =
  "我是初二学生，请多用生活例子讲解，公式推导步骤写详细，不要用英文术语。";

const EMPTY: Settings = {
  nickname: "同学",
  persona: "温柔鼓励型",
  study_mode: "self",
  custom_instructions: "",
  tts_rate: 1,
  subject: "",
  model: "deepseek-chat",
  temperature: 0.7,
  max_tokens: 4096,
  tts_engine: "edge-tts",
  json_strictness: "宽松",
  tts_voice: "zh-CN-XiaoxiaoNeural",
  ui_theme: "notion",
};

/**
 * 设置页：简易设置（学生）+ 高级设置（高级用户）两个 Tab。
 * 保存写入 user_settings 表，讲解/测评/判分实时生效。
 */
export default function SettingsPage() {
  const [tab, setTab] = useState<"basic" | "advanced">("basic");
  const [settings, setSettings] = useState<Settings>(EMPTY);
  const [options, setOptions] = useState<Options | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/settings");
        const d = await res.json();
        setSettings({ ...EMPTY, ...d.settings });
        setOptions(d.options);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  function patch<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
    // 回答模式即时写 localStorage：讲解页/首页的 useStudyMode 跨组件读取
    if (key === "study_mode" && typeof value === "string") {
      try {
        localStorage.setItem("study_mode", value);
      } catch {
        /* 存储满忽略 */
      }
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail ?? `保存失败（${res.status}）`);
      }
      const d = await res.json();
      setSettings({ ...EMPTY, ...d.settings });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  /** 用所选音色试听一句（走 /api/tts/sync，真人语音 + 当前语速）。 */
  async function previewVoice() {
    setError(null);
    try {
      const res = await fetch("/api/tts/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `${settings.nickname}你好，我是你的 AI 老师。`, voice: settings.tts_voice }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail ?? `试听失败（${res.status}）`);
      }
      const data = await res.json();
      const audio = previewAudioRef.current ?? new Audio();
      previewAudioRef.current = audio;
      audio.src = `data:audio/mpeg;base64,${data.audio_base64}`;
      audio.playbackRate = settings.tts_rate;
      await audio.play();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** 用当前语速试听一句（走 tts-studio，真实验证引擎与速率）。 */
  async function preview() {
    setError(null);
    try {
      const res = await fetch("/api/tts-studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `${settings.nickname}你好，这是当前语速的试听效果。`,
          engine: settings.tts_engine,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail ?? `试听失败（${res.status}）`);
      }
      const data = await res.json();
      const audio = previewAudioRef.current ?? new Audio();
      previewAudioRef.current = audio;
      audio.src = data.audio_url;
      audio.playbackRate = settings.tts_rate;
      await audio.play();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // 恢复默认（危险组）：写入默认值并保存
  const resetDefaults = async () => {
    if (!window.confirm("恢复全部设置为默认值？此操作立即生效。")) return;
    setSettings({ ...EMPTY });
    await save();
  };

  return (
    <section className="page-card settings-page">
      <header className="page-head">
        <h1>设置</h1>
        <p>称呼与性格会影响 AI 的每一句讲解；高级设置即时生效，请谨慎调整</p>
      </header>

      <FluidPill
        options={[
          { value: "basic", label: "简易设置" },
          { value: "advanced", label: "高级设置" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "basic" && (
        <>
          {/* 组 1：个人与老师（单项保存，左右排，扫描效率优先） */}
          <section className="settings-group">
            <h2 className="settings-group-title">个人与老师</h2>
            <div className="settings-line">
              <div className="settings-line-text">
                <span className="settings-label">你的称呼</span>
                <span className="settings-hint">AI 会在讲解开头称呼你</span>
              </div>
              <input
                type="text"
                className="settings-input"
                value={settings.nickname}
                maxLength={20}
                onChange={(e) => patch("nickname", e.target.value)}
                placeholder="同学"
              />
            </div>
            <div className="settings-line">
              <div className="settings-line-text">
                <span className="settings-label">回答模式</span>
                <span className="settings-hint">自学＝直接讲透；辅导＝苏格拉底式反问引导</span>
              </div>
              <FluidPill
                options={[
                  { value: "self", label: "自学模式" },
                  { value: "tutor", label: "辅导模式" },
                ]}
                value={settings.study_mode || "self"}
                onChange={(v) => patch("study_mode", v)}
              />
            </div>
            <div className="settings-line settings-line-stack">
              <div className="settings-line-text">
                <span className="settings-label">自定义指令</span>
                <span className="settings-hint">
                  告诉 AI 你的学习偏好，如：我是初二学生，请多用生活例子，公式步骤写详细，不要用英文术语。
                </span>
              </div>
              <textarea
                className="settings-textarea"
                rows={4}
                maxLength={500}
                value={settings.custom_instructions}
                onChange={(e) => patch("custom_instructions", e.target.value)}
                placeholder="写下你的学习偏好，AI 会在讲解、对话、出题时都遵循…"
              />
              <div className="settings-textarea-foot">
                <span className="settings-counter">
                  {settings.custom_instructions.length} / 500
                </span>
                <div className="settings-textarea-actions">
                  <button
                    className="btn ghost"
                    type="button"
                    onClick={() => patch("custom_instructions", EXAMPLE_INSTRUCTION)}
                  >
                    填入示例指令
                  </button>
                  <button
                    className="btn ghost"
                    type="button"
                    onClick={() => patch("custom_instructions", "")}
                    disabled={!settings.custom_instructions}
                  >
                    清空
                  </button>
                </div>
              </div>
            </div>
            <div className="settings-line">
              <div className="settings-line-text">
                <span className="settings-label">老师性格</span>
                <span className="settings-hint">影响讲解语气与纠错方式</span>
              </div>
              <select
                className="settings-input"
                value={settings.persona}
                onChange={(e) => patch("persona", e.target.value)}
              >
                {(options?.personas ?? ["温柔鼓励型"]).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div className="settings-line">
              <div className="settings-line-text">
                <span className="settings-label">老师声音</span>
                <span className="settings-hint">PDF 伴读与讲解朗读使用该真人音色</span>
              </div>
              <div className="settings-line-control">
                <select
                  className="settings-input"
                  value={settings.tts_voice}
                  onChange={(e) => patch("tts_voice", e.target.value)}
                >
                  {Object.entries(options?.tts_voices ?? { "zh-CN-XiaoxiaoNeural": "晓晓（温柔女声）" }).map(
                    ([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ),
                  )}
                </select>
                <button className="btn ghost" onClick={() => void previewVoice()}>试听</button>
              </div>
            </div>
            <div className="settings-line">
              <div className="settings-line-text">
                <span className="settings-label">朗读语速</span>
                <span className="settings-hint">作用于所有语音朗读与 PDF 伴读</span>
              </div>
              <div className="settings-line-control">
                <div className="settings-slider-row">
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={settings.tts_rate}
                    onChange={(e) => patch("tts_rate", Number(e.target.value))}
                    className="settings-slider"
                  />
                  <span className="settings-slider-val">{settings.tts_rate.toFixed(2)}×</span>
                </div>
                <button className="btn ghost" onClick={() => void preview()}>试听</button>
              </div>
            </div>
          </section>

          {/* 组 2：界面与学科 */}
          <section className="settings-group">
            <h2 className="settings-group-title">界面与学科</h2>
            <div className="settings-line">
              <div className="settings-line-text">
                <span className="settings-label">界面主题</span>
                <span className="settings-hint">全局配色 / 字体 / 圆角风格，保存后跨页面生效</span>
              </div>
              <select
                className="settings-input"
                value={settings.ui_theme}
                onChange={(e) => {
                  patch("ui_theme", e.target.value);
                  const theme = e.target.value;
                  localStorage.setItem("ui_theme", theme);
                  if (theme === "notion") document.documentElement.removeAttribute("data-theme");
                  else document.documentElement.setAttribute("data-theme", theme);
                }}
              >
                {Object.entries(options?.ui_themes ?? { notion: "默认（Notion 风格）" }).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div className="settings-line">
              <div className="settings-line-text">
                <span className="settings-label">偏好学科</span>
                <span className="settings-hint">AI 出题与举例会偏向该学科场景</span>
              </div>
              <select
                className="settings-input"
                value={settings.subject}
                onChange={(e) => patch("subject", e.target.value)}
              >
                <option value="">不指定</option>
                {(options?.subjects ?? ["数学"]).map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </section>
        </>
      )}

      {tab === "advanced" && (
        <section className="settings-group">
          <h2 className="settings-group-title">AI 引擎</h2>
          <div className="settings-line">
            <div className="settings-line-text">
              <span className="settings-label">模型</span>
              <span className="settings-hint">R1 更慢但推理更强，适合数学推导</span>
            </div>
            <select
              className="settings-input"
              value={settings.model}
              onChange={(e) => patch("model", e.target.value)}
            >
              {Object.entries(options?.models ?? { "deepseek-chat": "DeepSeek-V3" }).map(
                ([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ),
              )}
            </select>
          </div>
          <div className="settings-line">
            <div className="settings-line-text">
              <span className="settings-label">Temperature</span>
              <span className="settings-hint">越低越稳定，越高越发散</span>
            </div>
            <div className="settings-slider-row">
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={settings.temperature}
                onChange={(e) => patch("temperature", Number(e.target.value))}
                className="settings-slider"
              />
              <span className="settings-slider-val">{settings.temperature.toFixed(2)}</span>
            </div>
          </div>
          <div className="settings-line">
            <div className="settings-line-text">
              <span className="settings-label">Max Tokens</span>
              <span className="settings-hint">单次回答的最大长度</span>
            </div>
            <input
              type="number"
              className="settings-input"
              min={256}
              max={16384}
              step={256}
              value={settings.max_tokens}
              onChange={(e) => patch("max_tokens", Number(e.target.value) || 4096)}
            />
          </div>
          <div className="settings-line">
            <div className="settings-line-text">
              <span className="settings-label">TTS 引擎</span>
              <span className="settings-hint">本地引擎需部署在 127.0.0.1:9880</span>
            </div>
            <select
              className="settings-input"
              value={settings.tts_engine}
              onChange={(e) => patch("tts_engine", e.target.value)}
            >
              {(options?.tts_engines ?? ["edge-tts"]).map((e) => (
                <option key={e} value={e}>
                  {e === "edge-tts" ? "edge-tts（默认，极速）" : "本地 Qwen-TTS（高音质，需本地部署）"}
                </option>
              ))}
            </select>
          </div>
          <div className="settings-line">
            <div className="settings-line-text">
              <span className="settings-label">JSON 容错等级</span>
              <span className="settings-hint">宽松 = 自动修复截断/转义；严格 = 只做基本解析（调试用）</span>
            </div>
            <select
              className="settings-input"
              value={settings.json_strictness}
              onChange={(e) => patch("json_strictness", e.target.value)}
            >
              {(options?.json_strictness ?? ["宽松"]).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </section>
      )}

      {/* 危险区：与常规设置隔开（视觉上红色系、独立分组） */}
      <section className="settings-group settings-danger">
        <h2 className="settings-group-title">危险操作</h2>
        <div className="settings-line">
          <div className="settings-line-text">
            <span className="settings-label">恢复默认设置</span>
            <span className="settings-hint">全部设置回到出厂值，立即生效且不可撤销</span>
          </div>
          <button className="btn ghost danger" onClick={() => void resetDefaults()}>
            恢复默认
          </button>
        </div>
        <p className="settings-danger-note">删除教材请在对应教材的概览页操作（会同时删除其知识树与错题记录）。</p>
      </section>

      {error && <div className="error">{error}</div>}

      <div className="settings-footer">
        <PressButton className="btn primary" onClick={() => void save()} disabled={saving}>
          {saving ? "保存中…" : "保存设置"}
        </PressButton>
        {saved && <span className="settings-saved">已保存，讲解/测评即时生效</span>}
      </div>
    </section>
  );
}

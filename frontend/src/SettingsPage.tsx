import { useEffect, useRef, useState } from "react";

/** 后端返回的设置结构与可选项。 */
interface Settings {
  nickname: string;
  persona: string;
  tts_rate: number;
  subject: string;
  model: string;
  temperature: number;
  max_tokens: number;
  tts_engine: string;
  json_strictness: string;
}

interface Options {
  personas: string[];
  models: Record<string, string>;
  tts_engines: string[];
  json_strictness: string[];
  subjects: string[];
}

const EMPTY: Settings = {
  nickname: "同学",
  persona: "温柔鼓励型",
  tts_rate: 1,
  subject: "",
  model: "deepseek-chat",
  temperature: 0.7,
  max_tokens: 4096,
  tts_engine: "edge-tts",
  json_strictness: "宽松",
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

  return (
    <section className="page-card settings-page">
      <header className="page-head">
        <h1>设置</h1>
        <p>称呼与性格会影响 AI 的每一句讲解；高级设置即时生效，请谨慎调整</p>
      </header>

      <div className="settings-tabs">
        <button
          className={`settings-tab ${tab === "basic" ? "active" : ""}`}
          onClick={() => setTab("basic")}
        >
          简易设置
        </button>
        <button
          className={`settings-tab ${tab === "advanced" ? "active" : ""}`}
          onClick={() => setTab("advanced")}
        >
          高级设置
        </button>
      </div>

      {tab === "basic" && (
        <div className="settings-form">
          <label className="settings-row">
            <span className="settings-label">你的称呼</span>
            <input
              type="text"
              className="settings-input"
              value={settings.nickname}
              maxLength={20}
              onChange={(e) => patch("nickname", e.target.value)}
              placeholder="同学"
            />
            <span className="settings-hint">AI 会在讲解开头称呼你</span>
          </label>

          <label className="settings-row">
            <span className="settings-label">老师性格</span>
            <select
              className="settings-input"
              value={settings.persona}
              onChange={(e) => patch("persona", e.target.value)}
            >
              {(options?.personas ?? ["温柔鼓励型"]).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <span className="settings-hint">影响讲解语气与纠错方式</span>
          </label>

          <div className="settings-row">
            <span className="settings-label">朗读语速</span>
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
              <button className="btn ghost" onClick={() => void preview()}>
                试听
              </button>
            </div>
            <span className="settings-hint">作用于所有语音朗读与 PDF 伴读</span>
          </div>

          <label className="settings-row">
            <span className="settings-label">偏好学科</span>
            <select
              className="settings-input"
              value={settings.subject}
              onChange={(e) => patch("subject", e.target.value)}
            >
              <option value="">不指定</option>
              {(options?.subjects ?? ["数学"]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <span className="settings-hint">AI 出题与举例会偏向该学科场景</span>
          </label>
        </div>
      )}

      {tab === "advanced" && (
        <div className="settings-form">
          <label className="settings-row">
            <span className="settings-label">模型</span>
            <select
              className="settings-input"
              value={settings.model}
              onChange={(e) => patch("model", e.target.value)}
            >
              {Object.entries(options?.models ?? { "deepseek-chat": "DeepSeek-V3" }).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ),
              )}
            </select>
            <span className="settings-hint">R1 更慢但推理更强，适合数学推导</span>
          </label>

          <div className="settings-row">
            <span className="settings-label">Temperature</span>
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
            <span className="settings-hint">越低越稳定，越高越发散</span>
          </div>

          <label className="settings-row">
            <span className="settings-label">Max Tokens</span>
            <input
              type="number"
              className="settings-input"
              min={256}
              max={16384}
              step={256}
              value={settings.max_tokens}
              onChange={(e) => patch("max_tokens", Number(e.target.value) || 4096)}
            />
            <span className="settings-hint">单次回答的最大长度</span>
          </label>

          <label className="settings-row">
            <span className="settings-label">TTS 引擎</span>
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
            <span className="settings-hint">本地引擎需部署在 127.0.0.1:9880</span>
          </label>

          <label className="settings-row">
            <span className="settings-label">JSON 容错等级</span>
            <select
              className="settings-input"
              value={settings.json_strictness}
              onChange={(e) => patch("json_strictness", e.target.value)}
            >
              {(options?.json_strictness ?? ["宽松"]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <span className="settings-hint">
              宽松 = 自动修复截断/转义；严格 = 只做基本解析（调试用）
            </span>
          </label>
        </div>
      )}

      {error && <div className="error">{error}</div>}

      <div className="settings-footer">
        <button className="btn primary" onClick={() => void save()} disabled={saving}>
          {saving ? "保存中…" : "保存设置"}
        </button>
        {saved && <span className="settings-saved">已保存，讲解/测评即时生效</span>}
      </div>
    </section>
  );
}

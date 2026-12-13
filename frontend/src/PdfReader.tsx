import { useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { cleanForSpeech } from "./speechText";
import type { KnowledgeNode } from "./types";

// pdfjs worker：vite 下从依赖里引（打包成独立 chunk）
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

/**
 * PDF 伴读视图：左边 PDF 渲染（带荧光笔 + 字幕条），右边讲解文本。
 *
 * 朗读引擎：
 * - 优先 /api/tts-studio（音频 + 逐字时间戳）→ 荧光笔按时间戳在
 *   PDF 文本层上划动；
 * - 失败降级 /api/tts（纯音频流）→ 只有字幕条，无荧光笔。
 */
export default function PdfReader({
  materialId,
  materialName,
  node,
  onClose,
}: {
  materialId: number;
  materialName: string;
  node: KnowledgeNode;
  onClose: () => void;
}) {
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(node.page ?? 1);
  const [pageError, setPageError] = useState<string | null>(null);

  // 朗读状态机
  const [speechState, setSpeechState] = useState<"idle" | "loading" | "playing" | "paused">("idle");
  const [caption, setCaption] = useState("");
  const [rate, setRate] = useState(1.0);
  const [highlight, setHighlight] = useState<{ pageIndex: number; rects: DOMRect[]; text: string } | null>(null);
  const [engineUsed, setEngineUsed] = useState<"studio" | "fallback" | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);
  const pageRefs = useRef<Map<number, HTMLElement>>(new Map());
  const tokensRef = useRef<{ text: string; offset: number; duration: number }[]>([]);
  const rafRef = useRef<number | null>(null);

  const pdfUrl = useMemo(() => `/api/materials/${materialId}/download`, [materialId]);
  const cleanText = useMemo(() => cleanForSpeech(node.summary || node.title), [node]);

  useEffect(() => {
    return () => stopAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopAll() {
    abortRef.current?.abort();
    abortRef.current = null;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    setHighlight(null);
    setCaption("");
  }

  /** 在 PDF 文本层里找文本对应的 DOM 范围，返回矩形集合。 */
  function locateTextOnPage(pageNum: number, text: string): DOMRect[] | null {
    const container = pageRefs.current.get(pageNum);
    if (!container) return null;
    const spans = container.querySelectorAll(".react-pdf__Page__textContent span");
    const target = text.replace(/\s+/g, "");
    if (!target) return null;

    // 逐 span 累积匹配（PDF 文本层按 span 切分）
    let acc = "";
    const rects: DOMRect[] = [];
    for (const span of Array.from(spans)) {
      const t = (span.textContent ?? "").replace(/\s+/g, "");
      if (!t) continue;
      acc += t;
      if (acc.includes(target)) {
        rects.push(span.getBoundingClientRect());
        if (rects.length >= 3) break; // 最多高亮前 3 段
      } else if (target.startsWith(acc.slice(-Math.min(target.length, t.length)))) {
        // 部分命中：目标以此 span 开头
        rects.push(span.getBoundingClientRect());
      }
      if (acc.length > target.length * 3) break; // 超过 3 倍长度还没命中就放弃
    }
    return rects.length ? rects : null;
  }

  /** 荧光笔主循环：按当前播放时间找对应 token，更新高亮 + 字幕 + 翻页。 */
  function startHighlightLoop(audio: HTMLAudioElement) {
    const loop = () => {
      if (audio.paused || audio.ended) return;
      const t = audio.currentTime;
      const tokens = tokensRef.current;
      // 二分找当前 token
      let lo = 0;
      let hi = tokens.length - 1;
      let idx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const tok = tokens[mid];
        if (t < tok.offset) hi = mid - 1;
        else if (t > tok.offset + tok.duration) lo = mid + 1;
        else {
          idx = mid;
          break;
        }
      }
      if (idx >= 0) {
        // 字幕：当前 token 前后各扩 8 个字组成一句
        const ctx = tokens
          .slice(Math.max(0, idx - 8), idx + 9)
          .map((x) => x.text)
          .join("");
        setCaption(ctx);
        // 荧光笔：把当前句在 PDF 上定位
        if (ctx && ctx.length >= 4) {
          const rects = locateTextOnPage(currentPageRef.current, ctx.slice(0, 20));
          if (rects) {
            setHighlight({ pageIndex: currentPageRef.current, rects, text: ctx });
          }
        }
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  }

  // 翻页 ref：朗读循环里读最新页码
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;

  async function startSpeech() {
    stopAll();
    setSpeechState("loading");
    setEngineUsed(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      // ---- 优先 tts-studio（带时间戳）----
      const res = await fetch("/api/tts-studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleanText }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`studio ${res.status}`);
      const data = await res.json();
      if (controller.signal.aborted) return;

      tokensRef.current = data.tokens ?? [];
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.src = data.audio_url;
      audio.playbackRate = rate;
      audio.onended = () => {
        setSpeechState("idle");
        setHighlight(null);
        setCaption("");
      };
      await audio.play();
      setEngineUsed("studio");
      setSpeechState("playing");
      startHighlightLoop(audio);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      // ---- 降级 edge-tts（无时间戳 → 只字幕）----
      try {
        const res = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: cleanText }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`fallback ${res.status}`);
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        const audio = audioRef.current ?? new Audio();
        audioRef.current = audio;
        audio.src = URL.createObjectURL(blob);
        urlRef.current = audio.src;
        audio.playbackRate = rate;
        audio.onended = () => setSpeechState("idle");
        await audio.play();
        setEngineUsed("fallback");
        setSpeechState("playing");
        // 降级模式字幕：静态显示全文（无时间戳无法逐句）
        setCaption(cleanText.slice(0, 60) + "…");
      } catch (e2) {
        if ((e2 as Error).name === "AbortError") return;
        setSpeechState("idle");
        setCaption("语音合成失败，请稍后重试");
      }
    }
  }

  function pauseOrResume() {
    const audio = audioRef.current;
    if (!audio) return;
    if (speechState === "playing") {
      audio.pause();
      setSpeechState("paused");
      setHighlight(null);
    } else if (speechState === "paused") {
      void audio.play();
      setSpeechState("playing");
      startHighlightLoop(audio);
    }
  }

  function changeRate(r: number) {
    setRate(r);
    if (audioRef.current) audioRef.current.playbackRate = r;
  }

  function goToPage(p: number) {
    const target = Math.max(1, Math.min(numPages || 1, p));
    setCurrentPage(target);
    // 平滑滚动到该页
    pageRefs.current.get(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="pdf-reader">
      {/* 工具栏 */}
      <div className="pdf-toolbar">
        <button className="btn ghost" onClick={onClose}>
          返回讲解
        </button>
        <span className="pdf-title">
          {materialName} · {node.title}
        </span>
        <div className="pdf-nav">
          <button className="btn ghost" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1}>
            ‹
          </button>
          <span className="pdf-page-ind">
            <input
              type="number"
              value={currentPage}
              min={1}
              max={numPages || 1}
              onChange={(e) => goToPage(Number(e.target.value) || 1)}
            />
            / {numPages || "…"}
          </span>
          <button
            className="btn ghost"
            onClick={() => goToPage(currentPage + 1)}
            disabled={!!numPages && currentPage >= numPages}
          >
            ›
          </button>
        </div>
        <div className="pdf-controls">
          {speechState === "idle" ? (
            <button className="btn primary" onClick={() => void startSpeech()}>
              开始演讲
            </button>
          ) : (
            <button className="btn ghost" onClick={pauseOrResume} disabled={speechState === "loading"}>
              {speechState === "loading" ? "合成中…" : speechState === "paused" ? "继续" : "暂停"}
            </button>
          )}
          <select
            className="rate-select"
            value={rate}
            onChange={(e) => changeRate(Number(e.target.value))}
            aria-label="语速"
          >
            <option value={0.75}>0.75×</option>
            <option value={1}>1×</option>
            <option value={1.25}>1.25×</option>
            <option value={1.5}>1.5×</option>
          </select>
          {engineUsed === "fallback" && (
            <span className="pdf-engine-hint">降级模式（无荧光笔）</span>
          )}
        </div>
      </div>

      {/* PDF 渲染区 */}
      <div className="pdf-scroll">
        <Document
          file={pdfUrl}
          onLoadSuccess={({ numPages: n }) => setNumPages(n)}
          onLoadError={(e) => setPageError(String(e))}
          loading={<div className="pdf-loading">PDF 加载中…</div>}
          error={<div className="pdf-loading">PDF 加载失败：{pageError}</div>}
        >
          {Array.from({ length: numPages }, (_, i) => (
            <div
              key={i + 1}
              className="pdf-page-wrap"
              ref={(el) => {
                if (el) pageRefs.current.set(i + 1, el);
                else pageRefs.current.delete(i + 1);
              }}
            >
              <Page
                pageNumber={i + 1}
                width={760}
                renderTextLayer
                renderAnnotationLayer={false}
                loading=""
              />
              <div className="pdf-page-num">第 {i + 1} 页</div>
            </div>
          ))}
        </Document>
      </div>

      {/* 荧光笔覆盖层：绝对定位在可视页上方 */}
      {highlight &&
        highlight.rects.map((r, i) => (
          <div
            key={i}
            className="pdf-highlight"
            style={{
              top: r.top + window.scrollY,
              left: r.left,
              width: r.width,
              height: r.height,
            }}
          />
        ))}

      {/* 毛玻璃字幕条 */}
      {caption && (
        <div className="pdf-caption">
          <span>{caption}</span>
        </div>
      )}
    </div>
  );
}

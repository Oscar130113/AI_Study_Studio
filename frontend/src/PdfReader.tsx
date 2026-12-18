import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { PressButton } from "./motion/components";
import { useStudyMode } from "./useStudyMode";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { companion, companionScope, type CompanionSegment, type TtsBoundary } from "./api";
import type { KnowledgeNode } from "./types";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** 高分屏渲染上限：DPR 钳到 2，防 3x/4x 屏 canvas 内存爆炸。 */
const RENDER_DPR = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);

/**
 * PDF 伴读（第二阶段）：Web Speech 朗读 + 荧光笔同步 + 字幕。
 *
 * 关键设计：
 * - 朗读源 = 当前页文本层的真实文本（span 顺序、折叠空白）——这样
 *   onboundary 的 charIndex 与文本层字符偏移严格一致；
 * - 荧光笔 div 挂在每个页面容器内（absolute），与文本层同坐标系，
 *   随滚动/缩放自然跟随，不需要换算 viewport 偏移；
 * - 字幕：onboundary 触发时用 charIndex 反查所属句子并显示；
 * - 本阶段不自动翻页：读完整页即停。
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
  // ---- PDF 状态 ----
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(node.page ?? 1);
  const [scale, setScale] = useState(1.0);
  // Document file/options 记忆化：引用稳定 → react-pdf 不重复请求 PDF
  const docFile = useMemo(() => `/api/materials/${materialId}/download`, [materialId]);
  const docOptions = useMemo(() => ({ isEvalSupported: false }), []);
  /** 页码输入框草稿（随 currentPage 同步） */
  const [pageInput, setPageInput] = useState("1");
  useEffect(() => setPageInput(String(currentPage)), [currentPage]);
  const pdfScrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Map<number, HTMLElement>>(new Map());
  // 宽度自适应（分屏右栏，双向 fit）：
  /**
   * 缩放单一基准（需求 1-3）：
   * - ResizeObserver 只测量右栏可用宽 W = clientWidth - 48（padding 24×2）与高 H = clientHeight - 48；
   * - renderWidth = min(W, H ÷ 页面高宽比)（Fit Page 优先，整页完整可见不裁切）；
   * - 只把 renderWidth 传给 <Page width>；scale 是独立用户倍率（默认 1.0 显示 100%），
   *   窗口变化只重算 renderWidth，绝不改倍率；
   * - 页面宽高比由渲染完成的 canvas 测量（每页真实比例），测量前用 A4 1.414 兜底。
   * 注意：renderWidth 的容器高度按"溢出可见高度"计——即 fit-page 时页面完整容纳，纵向不裁切。
   */
  const [pageRatio, setPageRatio] = useState<number | null>(null); // 当前页真实 高/宽 比
  const pageRatioRef = useRef<number | null>(null);
  pageRatioRef.current = pageRatio;
  // 页面比例变化（翻页到不同版式）→ fit-page 重算（ResizeObserver 不感知内容变化）
  useEffect(() => {
    const el = pdfScrollRef.current;
    if (!el) return;
    const W = el.clientWidth - 48;
    const H = el.clientHeight - 48;
    const ratio = pageRatio ?? 1.414;
    setFitWidth(Math.max(320, Math.round(Math.min(W, H * ratio))));
  }, [pageRatio]);
  const [fitWidth, setFitWidth] = useState(700); // fit-page 基准宽（倍率 1.0 时的渲染宽）
  useEffect(() => {
    const el = pdfScrollRef.current;
    if (!el) return;
    const recalc = () => {
      const W = el.clientWidth - 48;   // padding 24×2
      const H = el.clientHeight - 48;
      const ratio = pageRatioRef.current ?? 1.414; // 高/宽
      // Fit Page（需求 3 字面语义）：整页完整容纳、水平垂直居中、零滚动条
      // renderWidth = min(W, H ÷ ratio)；想看大图用缩放 +/−（倍率独立，不影响基准）
      const w = Math.min(W, H / ratio);
      setFitWidth(Math.max(320, Math.round(w)));
    };
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    recalc();
    return () => ro.disconnect();
  }, []);


  // ---- 虚拟滚动状态 ----

  // ---- 朗读状态 ----
  const [speechState, setSpeechState] = useState<"idle" | "playing" | "paused">("idle");
  const [caption, setCaption] = useState("");
  const [rate, setRate] = useState(1.0);
  /** 荧光位置：页面内坐标（相对 page-wrap），多矩形（词跨行） */
  const [highlight, setHighlight] = useState<{ page: number; rects: DOMRect[] } | null>(null);
  /** PDF 文档级加载失败信息（显式展示，不白屏） */
  const [docError, setDocError] = useState<string | null>(null);
  /** 未定位到原书页码的一次性提示（节点无 page 字段时） */
  const [pageHint, setPageHint] = useState<string | null>(
    node.page ? null : "未定位到原书页码，已从第 1 页开始",
  );
  // 标题兜底：节点名空或"未命名"→ 回落教材名（禁止"未命名节点"出现在 UI）
  const nodeTitleSafe = !node.title || node.title.includes("未命名")
    ? materialName
    : node.title;
  /** 回答模式（伴读脚本按模式生成：自学=连贯播报 / 辅导=末尾抛思考题） */
  const { mode: studyMode } = useStudyMode();
  /** 教材伴读：真人语音播放器 + 当前段词级时间戳 */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const boundariesRef = useRef<TtsBoundary[]>([]);
  const rafRef = useRef<number | null>(null);
  const [ttsLoading, setTtsLoading] = useState(false);
  /** 伴读脚本（AI 讲解分段）与当前段索引 */
  const segsRef = useRef<CompanionSegment[]>([]);
  const segIdxRef = useRef(0);
  /** 范围备课模式标记（true=整节备课稿，false=旧的逐页模式） */
  const scopeRef = useRef(false);
  /** 当前备课覆盖的页码范围（用于头部展示） */
  const [scopeRange, setScopeRange] = useState<{ start: number; end: number; title: string } | null>(null);
  /** 左侧讲解面板：段列表数据（narration + keyquotes） */
  const [panelSegs, setPanelSegs] = useState<{ narration: string; keyquotes: string[] }[]>([]);
  /** 整句荧光笔：命中行矩形 + 扫过进度（0→1，随段时长平滑展开） */
  const [quoteHighlights, setQuoteHighlights] = useState<
    { page: number; rects: DOMRect[]; progress: number }[]
  >([]);
  const quoteProgressRafRef = useRef<number | null>(null);
  /** 讲解字幕（=当前段 narration，随段推进） */
  const [narrating, setNarrating] = useState("");
  /** 自动翻页（任务三开关，默认开）：关掉则只读当前页 */
  const [autoAdvance, setAutoAdvance] = useState(true);
  const autoAdvanceRef = useRef(autoAdvance);
  autoAdvanceRef.current = autoAdvance;
  /** 下一页文本层就绪后要执行的接力函数（翻页等待用） */
  const pendingNextPageRef = useRef<number | null>(null);
  /** 待圈画关键句（目标页尚未渲染出文本层时暂存，就绪后补画） */
  const pendingQuotesRef = useRef<{ page: number; quotes: string[] } | null>(null);

  const sentIdxRef = useRef(0);
  const nextTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 翻页函数 ref（goToPage 定义在其后，通过 ref 供朗读回调调用） */
  const goToPageRef = useRef<((p: number) => void) | null>(null);
  const stopSpeechRef = useRef<(() => void) | null>(null);
  const numPagesRef = useRef(0);
  numPagesRef.current = numPages;
  const speechPageRef = useRef<number | null>(null);
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const speechStateRef = useRef(speechState);
  speechStateRef.current = speechState;

  // 键盘 ←/→ 翻页（输入框聚焦时不劫持；播放中翻页=停止伴读，与工具栏一致）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        if (speechStateRef.current !== "idle") stopSpeechRef.current?.();
        const next = e.key === "ArrowLeft"
          ? currentPageRef.current - 1
          : currentPageRef.current + 1;
        goToPageRef.current?.(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      if (quoteProgressRafRef.current != null) cancelAnimationFrame(quoteProgressRafRef.current);
      if (nextTimer.current) clearTimeout(nextTimer.current);
    };
  }, []);

  const clearHighlight = useCallback(() => setHighlight(null), []);


  /** 在页面文本层定位一段原文（整句荧光笔）：跨 span 匹配 + 逐行合并连续矩形。 */
  const locateQuote = useCallback(
    (pageNum: number, quote: string): DOMRect[] | null => {
      const container = pageRefs.current.get(pageNum);
      if (!container) return null;
      const spans = Array.from(
        container.querySelectorAll<HTMLElement>(
          ".react-pdf__Page__textContent span, .react-pdf__textLayer__span",
        ),
      );
      if (!spans.length) return null;
      const q = quote.replace(/\s+/g, "");
      if (!q) return null;
      const stream = spans.map((sp) => (sp.textContent ?? "").replace(/\s+/g, ""));
      const full = stream.join("");
      const idx = full.indexOf(q);
      if (idx < 0) return null;
      const endIdx = idx + q.length;
      let acc = 0;
      const origin = container.getBoundingClientRect();
      // 命中 span 的**字符级 Range**：比整 span 矩形更贴合句首/句尾
      const hitSpans: { el: HTMLElement; start: number; end: number }[] = [];
      for (let si = 0; si < spans.length; si += 1) {
        const len = stream[si].length;
        const s0 = acc;
        const s1 = acc + len;
        acc = s1;
        if (s1 <= idx) continue;
        if (s0 >= endIdx) break;
        hitSpans.push({ el: spans[si], start: Math.max(0, idx - s0), end: Math.min(len, endIdx - s0) });
      }
      if (!hitSpans.length) return null;
      // 每个命中 span 用 Range 取字符级 clientRects（一个 span 跨多行会返回多行矩形）
      const lineRects: DOMRect[] = [];
      for (const { el, start, end } of hitSpans) {
        const node = el.firstChild;
        if (!node || el.textContent!.length < end) {
          // 文本节点结构异常 → 退化为整 span
          const r = el.getBoundingClientRect();
          lineRects.push(new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height));
          continue;
        }
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        for (const r of range.getClientRects()) {
          if (r.width < 1 || r.height < 1) continue;
          lineRects.push(new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height));
        }
      }
      // 同一行合并：top 相近（±3px）的矩形连成一条连续带
      const merged: DOMRect[] = [];
      const sortRects = [...lineRects].sort((a, b) => a.top - b.top || a.left - b.left);
      const sameLine = (a: DOMRect, b: DOMRect) => {
        // 同行：垂直中心距 < 较矮者的 45%（行距紧凑的 PDF 也稳定）
        const ca = a.top + a.height / 2;
        const cb = b.top + b.height / 2;
        return Math.abs(ca - cb) < Math.min(a.height, b.height) * 0.45;
      };
      for (const r of sortRects) {
        const prev = merged[merged.length - 1];
        if (prev && sameLine(prev, r) && r.left - (prev.left + prev.width) < 24) {
          // 同行且间距 < 24px 的相邻块 → 无缝合并成一条连续带（行高统一取两者中位）
          const left = Math.min(prev.left, r.left);
          const right = Math.max(prev.left + prev.width, r.left + r.width);
          // 行高取范围中位（避免高矮 span 混排时荧光带高低不齐）
          const h = (prev.height + r.height) / 2;
          const ca = (prev.top + prev.height / 2 + r.top + r.height / 2) / 2;
          merged[merged.length - 1] = new DOMRect(left, ca - h / 2, right - left, h);
          continue;
        }
        merged.push(new DOMRect(r.left, r.top, r.width, r.height));
      }
      return merged.length ? merged : null;
    },
    [],
  );

  /** 朗读一句：设 utterance，onboundary 做词级高亮 + 字幕。 */
  /**
   * 整句荧光笔：定位全部 keyquotes，progress 从 0 平滑扫到 1。
   * 扫过时长 = 本段音频时长（ms），切句时直接以新句开场（旧句整体淡出由 React 重渲染完成）。
   */
  const drawKeyquotes = useCallback(
    (pageNum: number, quotes: string[], durationMs: number) => {
      if (quoteProgressRafRef.current != null) {
        cancelAnimationFrame(quoteProgressRafRef.current);
        quoteProgressRafRef.current = null;
      }
      const animate = () => {
        const t0 = performance.now();
        const dur = Math.max(1200, Math.min(durationMs || 8000, 30000));
        const tick = (now: number) => {
          const k = Math.min(1, (now - t0) / dur);
          // Stageshow 节奏：起笔迅速（feedback 快）、行进匀速（拖曳真实）、收笔放缓（soft arrival）
          const eased = k < 0.12
            ? (k / 0.12) * 0.18                              // 起笔段快速铺开 18%
            : 0.18 + 0.82 * (0.5 - 0.5 * Math.cos(((k - 0.12) / 0.88) * Math.PI)); // 余弦缓入缓出至 100%
          setQuoteHighlights((prev) =>
            prev.length ? prev.map((h) => ({ ...h, progress: eased })) : prev,
          );
          if (k < 1) quoteProgressRafRef.current = requestAnimationFrame(tick);
        };
        quoteProgressRafRef.current = requestAnimationFrame(tick);
      };
      // 先摆好 0 进度矩形（等 locateQuote 完成），再起动画。
      // 跨页跳转后 textLayer 可能还没渲染 → 最多重试 8 次（250ms 间隔）。
      let attempt = 0;
      const place = () => {
        const found: { page: number; rects: DOMRect[]; progress: number }[] = [];
        for (const q of quotes) {
          const rects = locateQuote(pageNum, q);
          if (rects) found.push({ page: pageNum, rects, progress: 0 });
        }
        if (found.length) {
          setQuoteHighlights(found);
          requestAnimationFrame(animate);
          return;
        }
        // 本页没有命中：可能是 textLayer 未就绪 → 重试
        if (quotes.length > 0 && attempt < 8) {
          attempt += 1;
          quoteProgressRafRef.current = null;
          nextTimer.current = setTimeout(place, 250);
        } else {
          setQuoteHighlights(found);
        }
      };
      place();
    },
    [locateQuote],
  );

  /** 用 audio.currentTime 对齐边界 → 荧光笔 + 字幕（rAF 循环）。 */
  /** 字幕条逐词强调占位循环：音频时间轴驱动（低开销 rAF 保活）。 */
  const runCaptionLoop = useCallback(() => {
    const tick = () => {
      const audio = audioRef.current;
      if (!audio || audio.paused) {
        rafRef.current = null;
        return;
      }
      void audio.currentTime;
      rafRef.current = requestAnimationFrame(tick);
    };
    if (rafRef.current == null) rafRef.current = requestAnimationFrame(tick);
  }, []);

  /** 圈画本段关键句（依赖 locateQuote，见上方）。 */
  const playSegment = useCallback(
    async (pageNum: number, idx: number) => {
      const segs = segsRef.current;
      if (idx >= segs.length) {
        setSpeechState("idle");
        clearHighlight();
        setQuoteHighlights([]);
        return;
      }
      segIdxRef.current = idx;
      const seg = segs[idx];
      // 范围备课：每段自带页码 → 播到该段时自动翻到对应页（视觉跟随，语音不中断）
      const targetPage = seg.page ?? pageNum;
      if (targetPage !== currentPageRef.current) {
        goToPageRef.current?.(targetPage);
        // 等页面渲染后再画荧光笔（drawKeyquotes 内部有重试）
      }
      setNarrating(seg.narration);
      drawKeyquotes(targetPage, seg.keyquotes ?? [], seg.duration ?? (seg.boundaries?.length ? seg.boundaries[seg.boundaries.length - 1].offset_ms + seg.boundaries[seg.boundaries.length - 1].duration_ms : 0));
      setCaption(seg.narration);

      if (!seg.audio_base64) {
        nextTimer.current = setTimeout(() => void playSegment(pageNum, idx + 1), 2000);
        return;
      }
      boundariesRef.current = seg.boundaries ?? [];

      let audio = audioRef.current;
      if (!audio) {
        audio = new Audio();
        audioRef.current = audio;
        (window as unknown as Record<string, HTMLAudioElement>).__pdfAudio = audio;
      }
      audio.src = `data:audio/mpeg;base64,${seg.audio_base64}`;
      audio.playbackRate = rateRef.current;

      audio.onended = () => {
        if (speechStateRef.current !== "playing") return;
        clearHighlight();
        const next = idx + 1 < segs.length;
        if (next) {
          // 范围备课：段落连续播报，不因翻页中断；下一段自带页码时自动翻页
          nextTimer.current = setTimeout(() => void playSegment(targetPage, idx + 1), 250);
          return;
        }
        // 备课稿播完 → 结束（不再逐页重新生成）
        setSpeechState("idle");
        setQuoteHighlights([]);
        setCaption(scopeRef.current ? "本节伴读完毕" : "本页伴读完毕");
      };
      audio.onerror = () => {
        setSpeechState("idle");
        clearHighlight();
        setCaption("音频播放失败");
      };

      try {
        await audio.play();
      } catch {
        setSpeechState("idle");
        return;
      }
      if (speechStateRef.current !== "playing") return;
      runCaptionLoop();
    },
    [clearHighlight, drawKeyquotes, runCaptionLoop],
  );

  /**
   * 教材伴读：以【知识点为单位】一次性备课（跨页连续讲解）。
   *
   * 1. 优先按节点范围 page_start..page_end 请求 /companion/scope，得到整份备课稿；
   * 2. 每段自带 page，播到该段时自动翻页 + 圈画（语音连续，不逐页中断）；
   * 3. 范围缺失时后端按知识树/邻近节点兜底，绝不退回逐页模式；
   * 4. 接口失败才降级到旧的单页模式（保证可用）。
   */
  const startCompanionAt = useCallback(
    async (page: number) => {
      setSpeechState("playing");
      setTtsLoading(true);
      const nodeTitle = (node.title || "").trim();
      const rangeHint = node.page
        ? `第 ${node.page}${node.page_end && node.page_end > node.page ? `–${node.page_end}` : ""} 页`
        : `第 ${page} 页起`;
      setCaption(`${nodeTitle || "本节"} · AI 正在备课（${rangeHint}…）`);

      let reply: { segments: CompanionSegment[]; page_start?: number; page_end?: number } | null = null;
      try {
        const scoped = await companionScope(
          materialId,
          nodeTitle || `第 ${page} 页内容`,
          studyMode,
          node.page,
          node.page_end,
        );
        reply = scoped;
        scopeRef.current = true;
        setScopeRange({ start: scoped.page_start, end: scoped.page_end, title: nodeTitle });
      } catch (e) {
        // 降级：旧的单页备课（仍保证可用）
        try {
          const single = await companion(materialId, page, studyMode);
          reply = { segments: single.segments };
          scopeRef.current = false;
          setScopeRange(null);
        } catch {
          setTtsLoading(false);
          setSpeechState("idle");
          clearHighlight();
          setQuoteHighlights([]);
          setCaption(e instanceof Error ? e.message : "伴读生成失败");
          return;
        }
      }
      setTtsLoading(false);
      if (speechStateRef.current !== "playing") return; // 等待期间被停止
      if (!reply || reply.segments.length === 0) {
        setSpeechState("idle");
        setCaption("没有可讲解的内容");
        return;
      }
      segsRef.current = reply.segments;
      segIdxRef.current = 0;
      speechPageRef.current = page;
      setPanelSegs(reply.segments.map((sg) => ({ narration: sg.narration, keyquotes: sg.keyquotes ?? [] })));
      void playSegment(reply.segments[0]?.page ?? page, 0);
    },
    [materialId, playSegment, clearHighlight, node.title, node.page, node.page_end, studyMode],
  );

  const pauseOrResume = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (speechState === "playing") {
      audio.pause();
      setSpeechState("paused");
      clearHighlight();
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    } else if (speechState === "paused") {
      void audio.play();
      setSpeechState("playing");
      runCaptionLoop();
    }
  }, [speechState, clearHighlight, runCaptionLoop]);

  const stopSpeech = useCallback(() => {
    audioRef.current?.pause();
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (nextTimer.current) clearTimeout(nextTimer.current);
    sentIdxRef.current = 0;
    speechPageRef.current = null;
    boundariesRef.current = [];
    setSpeechState("idle");
    clearHighlight();
    setCaption("");
    scopeRef.current = false;
    setScopeRange(null);
  }, [clearHighlight]);

  /** 语速变更：audio 支持 playbackRate 热更（正在播的直接生效）。 */
  const changeRate = useCallback(
    (r: number) => {
      setRate(r);
      rateRef.current = r;
      if (audioRef.current) audioRef.current.playbackRate = r;
    },
    [],
  );

  // ---- 翻页与缩放 ----
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;

  const goToPage = useCallback(
    (p: number) => {
      const target = Math.max(1, Math.min(numPages || 1, p));
      const changed = currentPageRef.current !== target;
      setCurrentPage(target);
      currentPageRef.current = target;
      setPageInput(String(target));
      // 单页模式：换页即定位（渲染即视口）
      // 联动：翻页清旧页荧光笔/圈画（新页伴读时由 pendingQuotes/onRender 补画）
      if (changed) {
        setQuoteHighlights([]);
        quoteProgressRafRef.current != null && cancelAnimationFrame(quoteProgressRafRef.current);
      }
    },
    [numPages],
  );
  goToPageRef.current = goToPage;
  stopSpeechRef.current = stopSpeech;

  function zoom(delta: number) {
    setScale((s) => Math.max(0.5, Math.min(2.5, Number((s + delta).toFixed(2)))));
  }

  // 手动翻页时若在播放 → 停止（避免与接力状态机冲突）
  function onPageChange(p: number) {
    if (speechState !== "idle") stopSpeech();
    goToPage(p);
  }

  // ═══ 任务一核心：新页文本层就绪 → 无缝接力 ═══
  // Page 的 renderTextLayer 完成后调用 onCustomTextRender 或用 MutationObserver；
  // react-pdf 提供 onRenderTextLayerSuccess（v9+），渲染完一页文本层即触发。
  const tryResumeFromPage = useCallback((pn: number) => {
    // 伴读模式：onended 已直接调用 startCompanionAt(nextPage)，
    // 这里只消费/清掉 pending 标记，防止残留回调误触发。
    if (pendingNextPageRef.current === pn) {
      pendingNextPageRef.current = null;
    }
  }, []);

  // 文本层渲染完成后（切页/缩放）若朗读锁定的是本页则刷新坐标基准
  useEffect(() => {
    if (speechState !== "idle") {
      // 缩放导致文本层重排：荧光坐标失效，直接清除等待下一个 boundary
      clearHighlight();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale]);

  return (
    <div className="pdf-reader">
      {/* 工具栏 */}
      <div className="pdf-toolbar">
        <button className="btn ghost" onClick={onClose}>
          返回讲解
        </button>
        <span className="pdf-title">
          {nodeTitleSafe}
        </span>
        <div className="pdf-nav">
          <button
            className="btn ghost"
            onClick={() => onPageChange(currentPage - 1)}
            disabled={currentPage <= 1}
          >
            ‹
          </button>
          <span className="pdf-page-ind">
            <input
              type="number"
              value={currentPage}
              min={1}
              max={numPages || 1}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v >= 1 && v <= (numPages || 1) && v !== currentPage) onPageChange(v);
              }}
            />
            / {numPages || "…"}
          </span>
          <button
            className="btn ghost"
            onClick={() => onPageChange(currentPage + 1)}
            disabled={!!numPages && currentPage >= numPages}
          >
            ›
          </button>
        </div>
        <div className="pdf-zoom">
          <button className="btn ghost" onClick={() => zoom(-0.15)} title="缩小">
            −
          </button>
          <span className="pdf-zoom-val">{Math.round(scale * 100)}%</span>
          <button className="btn ghost" onClick={() => zoom(0.15)} title="放大">
            ＋
          </button>
        </div>
        <div className="pdf-controls">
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
          <label className="pdf-auto-toggle" title="开启后读完整页自动接续下一页">
            <input
              type="checkbox"
              checked={autoAdvance}
              onChange={(e) => setAutoAdvance(e.target.checked)}
            />
            自动翻页
          </label>
        </div>
      </div>

      {pageHint && (
        <div className="pdf-page-hint" role="status">
          {pageHint}
          <button className="pdf-page-hint-close" onClick={() => setPageHint(null)} aria-label="关闭提示">
            ×
          </button>
        </div>
      )}

      {/* 左右分屏：左 = AI 讲解流（伴读激活态带弥散微光），右 = 教材单页 */}
      <div className="pdf-split">
      {/* 左：讲解/对话面板 */}
      <aside className={`pdf-side glow-wrap ${speechState === "playing" ? "playing" : ""}`}>
        <div className="pdf-side-head">
          <span className="pdf-side-title">
            AI 老师讲解
            {scopeRange && (
              <span className="pdf-side-scope" title="本节备课覆盖的教材页码">
                整节 · 第 {scopeRange.start}
                {scopeRange.end > scopeRange.start ? `–${scopeRange.end}` : ""} 页
              </span>
            )}
          </span>
          {ttsLoading && <span className="pdf-side-status">备课中…</span>}
          {!ttsLoading && speechState === "playing" && <span className="pdf-side-status live">讲解中 · 第 {segIdxRef.current + 1}/{panelSegs.length} 段</span>}
          {!ttsLoading && speechState !== "playing" && panelSegs.length > 0 && <span className="pdf-side-status">已暂停</span>}
        </div>
        <div className="pdf-side-body">
          {panelSegs.length === 0 && !caption && (
            <div className="pdf-side-empty">
              <p>点下方「开始伴读」，AI 老师会逐段讲解本页内容，</p>
              <p>重点句会自动圈画在右侧教材上。</p>
            </div>
          )}
          {panelSegs.map((sg, i) => (
            <div
              key={i}
              className={`pdf-side-seg ${speechState === "playing" && segIdxRef.current === i ? "active" : ""}`}
            >
              <div className="pdf-side-seg-num">第 {i + 1} 段</div>
              <p className="pdf-side-seg-text">{sg.narration}</p>
              {sg.keyquotes.length > 0 && (
                <div className="pdf-side-seg-quotes">
                  {sg.keyquotes.map((k, ki) => (
                    <span key={ki} className="pdf-side-quote-chip">「{k.slice(0, 18)}{k.length > 18 ? "…" : ""}」</span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* 底部固定控制区：字幕 + 播放控制 + 主按钮（显眼、不随流滚动） */}
        <div className="pdf-side-foot">
          {caption && (
            <div className="pdf-side-caption">
              {narrating && <span className="pdf-caption-tag">AI 讲解</span>}
              <p>{caption}</p>
            </div>
          )}
          <div className="pdf-side-controls">
            {speechState === "idle" ? (
              <PressButton
                className="btn primary pdf-start-btn"
                onClick={() => void startCompanionAt(currentPageRef.current)}
                disabled={ttsLoading}
              >
                {ttsLoading ? "备课中…" : "▶ 开始伴读"}
              </PressButton>
            ) : (
              <>
                <PressButton className="btn ghost" onClick={pauseOrResume}>
                  {speechState === "paused" ? "继续" : "暂停"}
                </PressButton>
                <PressButton className="btn ghost" onClick={stopSpeech}>停止</PressButton>
              </>
            )}
          </div>
        </div>
      </aside>

      {/* 右：教材单页渲染区 */}
      <div className="pdf-scroll" ref={pdfScrollRef}>
        <Document
          file={docFile}
          options={docOptions}
          onLoadSuccess={({ numPages: n }) => {
            setNumPages(n);
            setDocError(null);
          }}
          onLoadError={(e) => {
            console.error("PDF 加载失败:", e);
            setDocError(e?.message ?? "未知错误");
          }}
          onSourceError={(e) => {
            console.error("PDF 数据源错误:", e);
            setDocError(e?.message ?? "PDF 数据读取失败");
          }}
          loading={<div className="pdf-loading">PDF 加载中…</div>}
          error={
            <div className="pdf-error-box">
              <p className="pdf-error-title">PDF 加载失败</p>
              <p className="pdf-error-detail">{docError ?? "请确认文件存在且为有效 PDF"}</p>
              <button className="btn ghost" onClick={() => window.location.reload()}>
                刷新重试
              </button>
            </div>
          }
        >
          <div className="pdf-single-page" ref={(el) => {
              if (el) pageRefs.current.set(currentPage, el);
              else pageRefs.current.delete(currentPage);
            }}>
            <Page
              key={currentPage}
              pageNumber={currentPage}
              width={Math.round(fitWidth * scale)}
              devicePixelRatio={RENDER_DPR}
              renderTextLayer
              renderAnnotationLayer={false}
              onRenderSuccess={() => {
                const cv = pageRefs.current.get(currentPage)?.querySelector(".react-pdf__Page__canvas") as HTMLCanvasElement | null;
                if (cv && cv.height > 0) {
                  const ratio = cv.height / cv.width;
                  setPageRatio((prev) => (prev && Math.abs(prev - ratio) < 0.01 ? prev : ratio));
                }
              }}
              onRenderTextLayerSuccess={() => {
                tryResumeFromPage(currentPage);
                if (pendingQuotesRef.current?.page === currentPage) {
                  const pq = pendingQuotesRef.current;
                  pendingQuotesRef.current = null;
                  const found: { page: number; rects: DOMRect[]; progress: number }[] = [];
                  for (const q of pq.quotes) {
                    const rects = locateQuote(currentPage, q);
                    if (rects) found.push({ page: currentPage, rects, progress: 1 });
                  }
                  setQuoteHighlights(found);
                }
              }}
              loading={<span className="pdf-page-loading">渲染中…</span>}
            />
            {/* 整句荧光笔：绝对定位在单页容器内 */}
            {quoteHighlights.map((h) => {
              const totalW = h.rects.reduce((sum, r) => sum + r.width, 0) || 1;
              let budget = h.progress * totalW;
              return h.rects.map((r, ri) => {
                const w = Math.max(0, Math.min(budget, r.width));
                budget -= r.width;
                return (
                  <div
                    key={`q-${ri}`}
                    className="pdf-keyquote"
                    style={{ top: r.top, left: r.left, width: w, height: r.height }}
                  />
                );
              });
            })}
            {/* 逐词荧光层（保留兼容） */}
            {highlight?.page === currentPage &&
              highlight.rects.map((r, ri) => (
                <div
                  key={ri}
                  className="pdf-highlight"
                  style={{ top: r.top, left: r.left, width: r.width, height: r.height }}
                />
              ))}
          </div>
</Document>
      </div>

      </div>{/* /.pdf-split */}

      {/* 底部翻页栏：上一页/下一页 + 页码指示 */}
      <div className="pdf-pager">
        <button className="pdf-pager-btn" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1} aria-label="上一页">
          ← 上一页
        </button>
        <span className="pdf-pager-ind">
          第 <input
            className="pdf-pager-input"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const v = Number(pageInput);
                if (v >= 1 && v <= numPages) goToPage(v);
              }
            }}
            aria-label="页码"
          /> / {numPages} 页
        </span>
        <button className="pdf-pager-btn" onClick={() => goToPage(currentPage + 1)} disabled={currentPage >= numPages} aria-label="下一页">
          下一页 →
        </button>
      </div>

    </div>
  );
}

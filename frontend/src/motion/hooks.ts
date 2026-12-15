/**
 * hooks.ts — 复用动效 hooks（transform/opacity 优先，reduced-motion 全覆盖）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { EASE_TRAVEL, SPRING, prefersReducedMotion, tweenNumber } from "./springs";

/** 系统 reduced-motion 订阅（组件内响应式使用）。 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/* ───────── 组件 1：3D 倾斜光影面板 ───────── */
/**
 * TiltPanel：指针进入 → 面板绕 X/Y 轴倾斜（≤6°）+ 高光跟随；离开 → 阻尼复位。
 * 仅操作 transform（rotateX/rotateY）+ 一个 CSS 变量控制高光位置。
 */
export function useTilt(maxDeg = 6) {
  const ref = useRef<HTMLDivElement | null>(null);
  const raf = useRef(0);
  const reduced = useReducedMotion();

  const onMove = useCallback(
    (e: React.PointerEvent) => {
      if (reduced) return;
      const el = ref.current;
      if (!el) return;
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;  // 0..1
        const py = (e.clientY - r.top) / r.height;
        const ry = (px - 0.5) * 2 * maxDeg;          // 左右倾 → rotateY
        const rx = -(py - 0.5) * 2 * maxDeg;         // 上下倾 → rotateX
        el.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
        el.style.setProperty("--tilt-glow-x", `${(px * 100).toFixed(1)}%`);
        el.style.setProperty("--tilt-glow-y", `${(py * 100).toFixed(1)}%`);
        el.style.setProperty("--tilt-glow-o", "1");
      });
    },
    [maxDeg, reduced],
  );

  const onLeave = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    cancelAnimationFrame(raf.current);
    if (reduced) {
      el.style.transform = "";
      el.style.setProperty("--tilt-glow-o", "0");
      return;
    }
    // 阻尼复位：弹簧式关键帧（过冲 2° 后回正）
    el.animate(
      [
        { transform: el.style.transform || "perspective(900px)" },
        { transform: `perspective(900px) rotateX(1.2deg) rotateY(-1.2deg)`, offset: 0.6 },
        { transform: "perspective(900px) rotateX(0deg) rotateY(0deg)" },
      ],
      { duration: SPRING.tiltReset.durationMs, easing: EASE_TRAVEL },
    );
    el.style.transform = "";
    el.style.setProperty("--tilt-glow-o", "0");
  }, [reduced]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return { ref, onPointerMove: onMove, onPointerLeave: onLeave };
}

/* ───────── 组件 4：磁吸游标 + 滚动码表 ───────── */
/**
 * useMagnetGauge：指示线吸附最近数据点（百分比位置），数值随 tweenNumber 滚动。
 * 返回：容器 ref、指针位置 %、当前值；点击/指针移动即吸附。
 */
export function useMagnetGauge(points: number[], max: number, format?: (v: number) => string) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [posPct, setPosPct] = useState<number | null>(null);
  const [snapped, setSnapped] = useState<number | null>(null);
  const [display, setDisplay] = useState<string>("");
  const cancelRef = useRef<() => void>(() => undefined);
  const reduced = useReducedMotion();

  const snapTo = useCallback(
    (v: number) => {
      setSnapped(v);
      const from = Number(display.replace(/[^\d.]/g, "")) || 0;
      cancelRef.current();
      cancelRef.current = tweenNumber(from, v, reduced ? 0 : 600, (x) =>
        setDisplay(format ? format(x) : String(Math.round(x))),
      );
    },
    [display, format, reduced],
  );

  const locate = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      setPosPct(pct * 100);
      // 吸附最近数据点
      const px = pct * max;
      const nearest = points.reduce((a, b) => (Math.abs(b - px) < Math.abs(a - px) ? b : a));
      snapTo(nearest);
    },
    [max, points, snapTo],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (reduced) return;
      locate(e.clientX);
    },
    [locate, reduced],
  );
  const onPointerDown = useCallback((e: React.PointerEvent) => locate(e.clientX), [locate]);

  useEffect(() => () => cancelRef.current(), []);
  return { trackRef, posPct, snapped, display, onPointerMove, onPointerDown };
}

/* ───────── 组件 7：物理弹簧交错流 ───────── */
/**
 * useStaggerFlow：容器内 [data-stagger] 子元素依次弹入（stagger 48ms）。
 * 子项样式：opacity 0 → 1，translateY(12px) → 0，微过冲 scale 1.01 → 1。
 */
export function useStaggerFlow<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const items = Array.from(el.querySelectorAll<HTMLElement>("[data-stagger]"));
    if (!items.length) return;
    if (reduced) {
      items.forEach((it) => {
        it.style.opacity = "1";
        it.style.transform = "none";
      });
      return;
    }
    items.forEach((it, i) => {
      const delay = i * SPRING.stagger.stepMs;
      it.animate(
        [
          { opacity: 0, transform: "translateY(14px) scale(0.98)" },
          { opacity: 1, transform: "translateY(-2px) scale(1.01)", offset: 0.72 },
          { opacity: 1, transform: "translateY(0) scale(1)" },
        ],
        { duration: SPRING.stagger.enterMs, delay, easing: EASE_TRAVEL, fill: "backwards" },
      );
    });
  }, [reduced]);
  return ref;
}

/* ───────── 组件 8：弹性微缩触觉反馈 ───────── */
/**
 * usePressFeedback：按压 0.96 → 松手 1.02 → 1（弹簧微缩），内阴影加深。
 * 用于所有主按钮；键盘 Enter/Space 触发 click 时同样有效（keydown/keyup）。
 */
export function usePressFeedback<T extends HTMLElement = HTMLButtonElement>() {
  const ref = useRef<T | null>(null);
  const reduced = useReducedMotion();

  const down = useCallback(() => {
    const el = ref.current;
    if (!el || reduced) return;
    el.style.transform = `scale(${SPRING.press.down})`;
    el.style.setProperty("--press-shadow", "inset 0 2px 6px rgba(0,0,0,0.18)");
  }, [reduced]);

  const up = useCallback(() => {
    const el = ref.current;
    if (!el || reduced) return;
    el.animate(
      [
        { transform: `scale(${SPRING.press.down})` },
        { transform: `scale(${SPRING.press.overshoot})`, offset: 0.55 },
        { transform: "scale(1)" },
      ],
      { duration: SPRING.press.durationMs, easing: EASE_TRAVEL },
    );
    el.style.transform = "";
    el.style.setProperty("--press-shadow", "inset 0 0 0 rgba(0,0,0,0)");
  }, [reduced]);

  return {
    ref,
    onPointerDown: down,
    onPointerUp: up,
    onPointerLeave: up,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") down(); },
    onKeyUp: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") up(); },
  };
}

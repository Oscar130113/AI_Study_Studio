/**
 * springs.ts — 动效参数库（emilkowalski review-animations 十条对齐）
 *
 * 全部动效以 transform/opacity 为主（GPU-only，60fps）。
 * UI 过渡 ≤300ms；自定义曲线统一 cubic-bezier(0.45,0,0.1,1)（travel）。
 * 频率适配：高频操作（翻页）无动画；低频（⌘B 折叠）250ms。
 */

/** 统一 travel 曲线（emilkowalski P3：入出场用自定义强曲线，禁 ease-in） */
export const EASE_TRAVEL = "cubic-bezier(0.45, 0, 0.1, 1)";
/** 流体形变专用（需求 2 指定） */
export const EASE_FLUID = "cubic-bezier(0.65, 0, 0.35, 1)";

/** 弹簧物理参数（WAAPI 无原生 spring——用弹性关键帧近似） */
export const SPRING = {
  /** 阻尼弹性抽屉：橡皮筋 0.3，松手按速度吸附 */
  drawer: { damping: 0.3, stiffness: 180, durationMs: 320 },
  /** 按钮按压：0.96 → 1.02 → 1 */
  press: { down: 0.96, overshoot: 1.02, durationMs: 160 },
  /** 3D 倾斜复位：阻尼回中 */
  tiltReset: { durationMs: 420 },
  /** 弹簧交错流入场（组件 7） */
  stagger: { enterMs: 320, stepMs: 48 }, // step 40–60ms 区间取 48
} as const;

/** 尊重系统 reduced-motion：动画调用方先查此标志，直接落到终态 */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 数值滚动（磁吸码表）：rAF 补间 + easeOut，reduced-motion 直达终值 */
export function tweenNumber(
  from: number,
  to: number,
  ms: number,
  onTick: (v: number) => void,
): () => void {
  if (prefersReducedMotion()) {
    onTick(to);
    return () => undefined;
  }
  const t0 = performance.now();
  let raf = 0;
  const tick = (now: number) => {
    const k = Math.min(1, (now - t0) / ms);
    const eased = 1 - Math.pow(1 - k, 2); // easeOut
    onTick(from + (to - from) * eased);
    if (k < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

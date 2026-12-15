/**
 * components.tsx — 交互动效组件（Notion+Distill 克制风：一次一件事、≤300ms、无浮夸光效）。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { EASE_FLUID, EASE_TRAVEL, SPRING, prefersReducedMotion } from "./springs";
import { usePressFeedback, useTilt } from "./hooks";

/* ───────── 组件 1：3D 倾斜光影面板 ───────── */
export function TiltPanel({ children, className = "", maxDeg = 5 }: {
  children: ReactNode;
  className?: string;
  maxDeg?: number; // 倾斜上限（默认 5°，需求 ≤6°）
}) {
  const tilt = useTilt(maxDeg);
  return (
    <div className={`tilt-panel ${className}`} ref={tilt.ref} onPointerMove={tilt.onPointerMove} onPointerLeave={tilt.onPointerLeave}>
      {children}
    </div>
  );
}

/* ───────── 组件 2：流体胶囊形变（分段切换）───────── */
/** 滑动胶囊指示器 + 选项；cubic-bezier(0.65,0,0.35,1) 形变平移。 */
export function FluidPill<T extends string>({ options, value, onChange }: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const refs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    const el = refs.current.get(value);
    if (!el) return;
    setPill({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value]);

  return (
    <div className="fluid-pill" role="tablist">
      {pill && (
        <span
          className="fluid-pill-thumb"
          style={{
            transform: `translateX(${pill.left}px)`,
            width: pill.width,
            transition: prefersReducedMotion() ? "none" : `transform 260ms ${EASE_FLUID}, width 260ms ${EASE_FLUID}`,
          }}
          aria-hidden="true"
        />
      )}
      {options.map((o) => (
        <button
          key={o.value}
          ref={(el) => { refs.current.set(o.value, el); }}
          role="tab"
          aria-selected={value === o.value}
          className={`fluid-pill-item ${value === o.value ? "active" : ""}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ───────── 组件 3：共享元素无缝展开（FLIP）───────── */
/**
 * SharedExpand：点击卡片 → 详情面板从卡片位置 FLIP 展开到全屏（无白屏推屏）。
 * 用法：<SharedExpand expanded={open} originRect={rect}>…</SharedExpand>
 */
export function SharedExpand({ expanded, originRect, children, onClose }: {
  expanded: boolean;
  originRect: DOMRect | null;
  children: ReactNode;
  onClose: () => void;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotionSafe();

  useEffect(() => {
    const el = layerRef.current;
    if (!el || !expanded) return;
    if (reduced || !originRect) {
      el.style.opacity = "1";
      el.style.transform = "none";
      return;
    }
    // FLIP：First(卡片位置) → Invert(反向变换) → Play(播放到 0)
    const first = originRect;
    const last = el.getBoundingClientRect();
    const sx = first.width / Math.max(1, last.width);
    const sy = first.height / Math.max(1, last.height);
    el.animate(
      [
        {
          transform: `translate(${first.left - last.left}px, ${first.top - last.top}px) scale(${sx}, ${sy})`,
          borderRadius: "8px",
        },
        { transform: "translate(0, 0) scale(1, 1)", borderRadius: "var(--radius-cards, 12px)" },
      ],
      { duration: 280, easing: EASE_TRAVEL },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  if (!expanded) return null;
  return (
    <div className="shared-expand" ref={layerRef} role="dialog" aria-modal="true">
      <button className="shared-expand-close" onClick={onClose} aria-label="收起">✕</button>
      {children}
    </div>
  );
}

/** 内部：避免循环依赖的轻量 reduced 读取 */
function useReducedMotionSafe(): boolean {
  const [r, setR] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(mq.matches);
    const on = () => setR(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return r;
}

/* ───────── 组件 6：动态弥散光晕边框（仅 AI 讲解激活态）───────── */
/** GlowBorder：低透明度毛玻璃 + 缓慢旋转 conic 微光（12s/圈，激活态专用）。 */
export function GlowBorder({ active, children, className = "" }: {
  active: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`glow-border ${active ? "on" : ""} ${className}`} data-glow={active}>
      <div className="glow-border-rotor" aria-hidden="true" />
      <div className="glow-border-inner">{children}</div>
    </div>
  );
}

/* ───────── 组件 8：PressButton（弹性微缩触觉）───────── */
export function PressButton({ children, className = "", onClick, disabled, title }: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
}) {
  const press = usePressFeedback();
  return (
    <button
      className={`press-btn ${className}`}
      ref={press.ref}
      onPointerDown={press.onPointerDown}
      onPointerUp={press.onPointerUp}
      onPointerLeave={press.onPointerLeave}
      onKeyDown={press.onKeyDown}
      onKeyUp={press.onKeyUp}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {children}
    </button>
  );
}

// SPRING 保留导出（抽屉组件在 Sidebar 内联实现时引用）
export { SPRING, EASE_TRAVEL, EASE_FLUID };

/* ───────── 组件 5：阻尼弹性抽屉（速度吸附）───────── */
/**
 * useDrawerSpring：拖拽侧栏/抽屉松手后按最后速度吸附到最近锚点（0/1），
 * 橡皮筋阻尼 0.3——超出边界按 0.3 比例阻尼显示。
 * 供移动端抽屉与侧栏拖拽把手使用；桌面折叠仍走 CSS width（豁免已记录）。
 */
export function useDrawerSpring(drawerRef: React.RefObject<HTMLElement | null>, width: number) {
  const state = useRef<{ x: number; t: number; vx: number } | null>(null);
  const reduced = useReducedMotionSafe();

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    state.current = { x: e.clientX, t: performance.now(), vx: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }, []);

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const st = state.current;
      const el = drawerRef.current;
      if (!st || !el) return;
      const now = performance.now();
      const dt = Math.max(1, now - st.t);
      st.vx = ((e.clientX - st.x) / dt) * 1000; // px/s
      st.x = e.clientX;
      st.t = now;
      // 橡皮筋：位移超出 [0, width] 时按 0.3 阻尼
      const raw = e.clientX;
      const damped = raw < 0 ? raw * 0.3 : raw > width ? width + (raw - width) * 0.3 : raw;
      el.style.transform = `translateX(${damped - width}px)`;
    },
    [drawerRef, width],
  );

  const onPointerUp = useCallback(() => {
    const st = state.current;
    const el = drawerRef.current;
    if (!st || !el || reduced) {
      if (el) el.style.transform = "";
      state.current = null;
      return;
    }
    // 速度吸附：vx > 200 → 开；vx < -200 → 关；否则按位置
    const open = st.vx > 200 ? true : st.vx < -200 ? false : st.x > width / 2;
    el.animate(
      [
        { transform: el.style.transform || "translateX(0)" },
        { transform: `translateX(${open ? 0 : -width}px)` },
      ],
      { duration: SPRING.drawer.durationMs, easing: EASE_TRAVEL },
    );
    state.current = null;
  }, [drawerRef, reduced, width]);

  return { onPointerDown, onPointerMove, onPointerUp };
}


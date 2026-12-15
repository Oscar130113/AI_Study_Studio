/**
 * MagnetGauge — 磁吸游标 + 滚动码表（需求 4）。
 * 横轴铺数据点，指针自动吸附最近点，数值 tweenNumber 滚动联动。
 * reduced-motion：无游标动画，点击直达数值。
 */
import { useMagnetGauge } from "./hooks";

export function MagnetGauge({ points, max = 100, format }: {
  points: number[];
  max?: number;
  format?: (v: number) => string;
}) {
  const { trackRef, posPct, snapped, display, onPointerMove, onPointerDown } = useMagnetGauge(points, max, format);
  return (
    <div
      className="magnet-gauge"
      ref={trackRef}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      role="slider"
      aria-label="每日完成率"
      aria-valuenow={snapped ?? undefined}
      aria-valuemin={0}
      aria-valuemax={max}
    >
      <div className="magnet-gauge-track" />
      {points.map((v, i) => (
        <span
          key={i}
          className={`magnet-gauge-dot ${snapped === v ? "snapped" : ""}`}
          style={{ left: `${(v / max) * 100}%` }}
          data-stagger={undefined}
        />
      ))}
      {posPct != null && (
        <span className="magnet-gauge-cursor" style={{ transform: `translateX(${posPct}px)` }}>
          <span className="magnet-gauge-val">{display}</span>
        </span>
      )}
    </div>
  );
}

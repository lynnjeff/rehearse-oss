import { formatClock, lengthBand, ringProgress } from "@/lib/metrics/length";
import { cx } from "@/lib/utils";

const BAND_COLOR = {
  green: "#2faf6a",
  amber: "#e0a23a",
  red: "#e15b48",
};

export function TimerRing({
  elapsedMs,
  size = 250,
  dark = true,
}: {
  elapsedMs: number;
  size?: number;
  dark?: boolean;
}) {
  const band = lengthBand(elapsedMs);
  const color = BAND_COLOR[band];
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const dash = circumference * ringProgress(elapsedMs);

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" className={dark ? "stroke-[#2a2623]" : "stroke-line"} strokeWidth="7" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <p className={cx("font-serif text-[68px] leading-none tracking-tight", dark ? "text-white" : "text-ink")}>
          {formatClock(elapsedMs)}
        </p>
        <p className={cx("mt-1 text-sm", dark ? "text-white/60" : "text-muted")}>Target 2:00</p>
      </div>
    </div>
  );
}

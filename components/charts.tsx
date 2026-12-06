import { formatClock } from "@/lib/metrics/length";

export function LengthChart({ valuesMs }: { valuesMs: number[] }) {
  const width = 320;
  const height = 150;
  const max = Math.max(240_000, ...valuesMs, 1);
  const left = 36;
  const top = 8;
  const plotWidth = width - left - 8;
  const plotHeight = height - 28;
  const y = (value: number) => top + plotHeight - (value / max) * plotHeight;
  const step = valuesMs.length <= 1 ? 0 : plotWidth / (valuesMs.length - 1);
  const points = valuesMs.map((value, index) => `${left + index * step},${y(value)}`).join(" ");
  const ticks = [240_000, 180_000, 120_000];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Answer length over recent sessions">
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={left}
            x2={width - 8}
            y1={y(tick)}
            y2={y(tick)}
            className={tick === 120_000 ? "stroke-coral" : "stroke-line"}
            strokeDasharray={tick === 120_000 ? "4 4" : "0"}
            strokeWidth="1"
          />
          <text x="0" y={y(tick) + 4} className="fill-muted" fontSize="10">
            {formatClock(tick)}
          </text>
        </g>
      ))}
      {valuesMs.length > 0 ? (
        <polyline fill="none" className="stroke-teal" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" points={points} />
      ) : null}
      {valuesMs.map((value, index) => (
        <circle key={index} cx={left + index * step} cy={y(value)} r="3" className="fill-teal" />
      ))}
      {valuesMs.map((_, index) => (
        <text key={`x-${index}`} x={left + index * step} y={height - 4} textAnchor="middle" className="fill-muted" fontSize="10">
          {index + 1}
        </text>
      ))}
    </svg>
  );
}

const TONE = { teal: "stroke-teal", amber: "stroke-amber" } as const;

/** tone picks a theme color, so the line reads in light and dark. */
export function MiniChart({
  values,
  tone,
}: {
  values: number[];
  tone: keyof typeof TONE;
}) {
  const width = 150;
  const height = 64;
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = values.length <= 1 ? 0 : width / (values.length - 1);
  const points = values
    .map((value, index) => {
      const x = index * step;
      const y = 8 + (1 - (value - min) / span) * (height - 16);
      return `${x},${y}`;
    })
    .join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 w-full" aria-hidden>
      <polyline fill="none" className={TONE[tone]} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" points={points} />
    </svg>
  );
}

import { useState } from "react";
import { fmtInt } from "@/client/components/optic";

type Line = {
  label: string;
  color: string;
  /** One per month; null when that month has no data. */
  values: (number | null)[];
};

const compact = new Intl.NumberFormat(undefined, { notation: "compact" });

/** The next 1, 2, 2.5 or 5 × 10ⁿ at or above the value, so half of it reads well. */
function niceMax(value: number) {
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, value)));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * unit >= value) ?? 10;
  return Math.max(2, step * unit);
}

/**
 * Several domains on one scale, month by month. Domains refresh on different
 * days, so a month can be missing for some of them: its line joins the months
 * on either side instead of dropping to zero, and the tooltip shows a dash.
 */
export function VisibilityLines({
  months,
  lines,
  label,
}: {
  months: string[];
  lines: Line[];
  label: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceMax(
    Math.max(0, ...lines.flatMap((l) => l.values.map(Number))),
  );
  const x = (index: number) =>
    months.length <= 1 ? 50 : (index / (months.length - 1)) * 100;
  const y = (value: number) => 100 - (value / top) * 100;

  return (
    <div className="mt-3 pl-11" role="img" aria-label={label}>
      <div
        className="relative h-56"
        onMouseMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const fraction = (event.clientX - box.left) / box.width;
          setActive(
            Math.round(
              Math.max(0, Math.min(1, fraction)) * (months.length - 1),
            ),
          );
        }}
        onMouseLeave={() => setActive(null)}
      >
        {[top, top / 2, 0].map((tick) => (
          <div
            key={tick}
            className="absolute inset-x-0 border-t border-[var(--o-line)]"
            style={{ top: `${y(tick)}%` }}
          >
            <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] text-[var(--o-ink-3)] tabular-nums">
              {compact.format(tick)}
            </span>
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          aria-hidden
        >
          {lines.map((line, index) => (
            <polyline
              key={line.label}
              points={line.values
                .flatMap((v, i) => (v === null ? [] : [`${x(i)},${y(v)}`]))
                .join(" ")}
              fill="none"
              stroke={line.color}
              strokeWidth={index === 0 ? 3 : 1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {active !== null ? (
          <>
            <div
              className="absolute inset-y-0 w-px bg-[var(--o-line-2)]"
              style={{ left: `${x(active)}%` }}
            />
            <div
              className="pointer-events-none absolute top-1 z-10 min-w-44 rounded-md border border-[var(--o-line-2)] bg-[var(--o-raised)] px-2.5 py-2 text-[12px] text-[var(--o-ink-2)] shadow-lg"
              style={
                x(active) > 50
                  ? { right: `calc(${100 - x(active)}% + 12px)` }
                  : { left: `calc(${x(active)}% + 12px)` }
              }
            >
              <div className="text-[var(--o-ink-3)]">{months[active]}</div>
              {lines.map((line) => {
                const value = line.values[active];
                return (
                  <div key={line.label} className="flex items-center gap-1.5">
                    <span
                      className="size-2 rounded-full"
                      style={{ background: line.color }}
                    />
                    {line.label}
                    <b className="ml-auto pl-3 font-semibold text-[var(--o-ink)] tabular-nums">
                      {value === null ? "–" : fmtInt(value)}
                    </b>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
      <div
        className="mt-2 flex justify-between text-[11px] text-[var(--o-ink-3)]"
        aria-hidden
      >
        <span>{months[0]}</span>
        <span>{months.at(-1)}</span>
      </div>
    </div>
  );
}

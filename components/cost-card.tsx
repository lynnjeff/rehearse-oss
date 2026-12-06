"use client";

import { useId, useState } from "react";
import { costHeadline, costRows } from "@/lib/cost/format";
import type { SessionCost, SessionMode } from "@/lib/types";

export const COST_NOTE = "This is an estimate from this session's use. The actual bill can differ a little.";

export function EstimatePill() {
  return (
    <span className="shrink-0 rounded-full bg-cream px-2 py-0.5 text-[10px] font-bold tracking-wide text-muted">ESTIMATE</span>
  );
}

/** Small, secondary cost line for the debrief. Tap to see voice, coaching, and transcription. */
export function CostCard({
  cost,
  mode,
  pending = false,
  defaultOpen = false,
}: {
  cost: SessionCost | null | undefined;
  mode: SessionMode;
  pending?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  if (!cost) {
    return (
      <section className="mt-5 rounded-[22px] border border-line bg-card px-4 py-3" aria-label="Cost">
        <p className="text-[11px] font-bold tracking-[0.14em] text-muted">COST</p>
        <p className="mt-1 text-sm text-muted">
          {pending ? "The cost estimate shows up once this session syncs." : "No cost estimate for this session."}
        </p>
      </section>
    );
  }

  return (
    <section className="mt-5 rounded-[22px] border border-line bg-card px-4 py-3" aria-label="Cost">
      <button
        type="button"
        className="flex w-full items-center gap-3 text-left"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="flex-1">
          <span className="block text-[11px] font-bold tracking-[0.14em] text-muted">COST</span>
          <span className="mt-0.5 block font-serif text-lg leading-snug">{costHeadline(cost)}</span>
          {open ? null : <span className="block text-xs text-muted">Tap for a breakdown</span>}
        </span>
        <EstimatePill />
        <span aria-hidden className={`text-lg text-muted transition-transform ${open ? "rotate-90" : ""}`}>
          ›
        </span>
      </button>
      {open ? (
        <div id={panelId}>
          <ul className="mt-3 divide-y divide-line border-t border-line">
            {costRows(cost, mode).map((row) => (
              <li key={row.name} className="flex items-start gap-3 py-2">
                <span className="flex-1">
                  <span className="block text-sm font-semibold">{row.label}</span>
                  <span className="block text-xs text-muted">{row.note}</span>
                </span>
                <span className={row.amount === "Included" ? "text-sm text-muted" : "font-serif text-base"}>{row.amount}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">{COST_NOTE}</p>
        </div>
      ) : null}
    </section>
  );
}

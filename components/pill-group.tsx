"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/lib/utils";

/** The setup screen's pill look, shared so every pill in the app matches. */
export const PILL_BASE = "rounded-2xl px-2 text-sm font-bold";
export const PILL_ON = "bg-teal text-white";
export const PILL_OFF = "border border-line bg-card";

export type PillOption<T extends string> = { value: T; label: ReactNode; hint?: ReactNode };

/**
 * The setup screen's two-wide pills ("Question by question" / "Live", the live voices) as one radio group.
 * Tab lands on the chosen pill; arrow keys, Home and End move the choice.
 */
export function PillGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly PillOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const current = Math.max(0, options.findIndex((option) => option.value === value));

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = options.length - 1;
    const next =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? (index === last ? 0 : index + 1)
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? (index === 0 ? last : index - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next == null) return;
    event.preventDefault();
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  }

  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2">
      {options.map((option, index) => {
        const selected = index === current;
        return (
          <button
            key={option.value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => move(event, index)}
            className={cx("h-12", PILL_BASE, selected ? PILL_ON : PILL_OFF)}
          >
            {option.label}
            {option.hint ? (
              <span className={cx("block text-[11px] leading-tight font-semibold", selected ? "text-white/80" : "text-muted")}>{option.hint}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

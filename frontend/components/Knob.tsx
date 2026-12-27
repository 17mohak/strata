"use client";
import { useRef } from "react";
import { controls } from "@/lib/state/deck";

const SWEEP = 270;

/** Drag up or down, or round. The flutes are baked under fixed light; only the pointer line turns. */
export function Knob({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const grab = useRef<{ y: number; x: number; v: number } | null>(null);
  const set = (v: number) => {
    const next = Math.max(0, Math.min(1, v));
    if (Math.floor(next * 27) !== Math.floor(value * 27)) controls.sound("detent");
    onChange(next);
  };
  return (
    <div
      className="knob"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        grab.current = { y: e.clientY, x: e.clientX, v: value };
      }}
      onPointerMove={(e) => {
        const g = grab.current;
        if (g) set(g.v + (g.y - e.clientY + (e.clientX - g.x) * 0.5) / 180);
      }}
      onPointerUp={() => (grab.current = null)}
      onPointerCancel={() => (grab.current = null)}
      onDoubleClick={() => set(0.85)}
      onKeyDown={(e) => {
        const d = { ArrowUp: 0.04, ArrowRight: 0.04, ArrowDown: -0.04, ArrowLeft: -0.04 }[e.key];
        if (d === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        set(value + d);
      }}
    >
      <i style={{ transform: `rotate(${(value - 0.5) * SWEEP}deg)` }} />
    </div>
  );
}

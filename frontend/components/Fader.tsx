"use client";
import { useRef } from "react";
import { controls } from "@/lib/state/deck";

/** A long-throw fader. Grab the cap anywhere, or the slot to bring the cap to your finger. */
export function Fader({ value, onChange, label, art, disabled }: { value: number; onChange: (v: number) => void; label: string; art: string; disabled?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const grab = useRef<{ y: number; v: number } | null>(null);
  const move = (v: number) => {
    const next = Math.max(0, Math.min(1, v));
    if ((next === 0 || next === 1) && next !== value) controls.sound("stop");
    onChange(next);
  };
  const drop = () => {
    grab.current = null;
    track.current!.classList.remove("held");
  };
  const travel = () => track.current!.clientHeight;
  return (
    <div
      ref={track}
      className="fader"
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-disabled={disabled}
      onPointerDown={(e) => {
        if (disabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add("held"); // or the motor would pull against the finger
        const r = track.current!.getBoundingClientRect();
        const onCap = (e.target as HTMLElement).classList.contains("cap");
        const v = onCap ? value : 1 - (e.clientY - r.top) / r.height;
        if (!onCap) move(v);
        grab.current = { y: e.clientY, v };
        controls.sound("slide");
      }}
      onPointerMove={(e) => grab.current && move(grab.current.v - (e.clientY - grab.current.y) / travel())}
      onPointerUp={drop}
      onPointerCancel={drop}
      onDoubleClick={() => !disabled && move(1)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.04;
        const to = { ArrowUp: value + step, ArrowRight: value + step, ArrowDown: value - step, ArrowLeft: value - step, PageUp: value + 0.2, PageDown: value - 0.2, Home: 0, End: 1 }[e.key];
        if (to === undefined || disabled) return;
        e.preventDefault();
        e.stopPropagation();
        move(to);
      }}
    >
      <div className="slot" />
      <div className="ticks" aria-hidden />
      <div className="cap" style={{ top: `${(1 - value) * 100}%`, backgroundImage: `url(/hw/fader_${art}.webp)` }} />
    </div>
  );
}

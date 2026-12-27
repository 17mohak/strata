"use client";
import { useEffect, useRef, useState } from "react";
import { controls } from "@/lib/state/deck";

/** Bat-handle toggle with two named positions. Five baked frames cover the throw. */
export function Toggle({ on, onChange, left, right, label }: { on: boolean; onChange: (v: boolean) => void; left: string; right: string; label: string }) {
  const [frame, setFrame] = useState(on ? 4 : 0);
  const now = useRef(frame);
  useEffect(() => {
    const goal = on ? 4 : 0;
    if (now.current === goal) return;
    const id = window.setInterval(() => {
      now.current += Math.sign(goal - now.current);
      setFrame(now.current);
      if (now.current === goal) window.clearInterval(id);
    }, 22);
    return () => window.clearInterval(id);
  }, [on]);
  return (
    <button type="button" className="toggle" role="switch" aria-checked={on} aria-label={`${label}: ${on ? right : left}`}
      onClick={() => {
        controls.sound("toggle");
        onChange(!on);
      }}>
      <span className={on ? "" : "now"}>{left}</span>
      <span className="bat">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {[0, 1, 2, 3, 4].map((f) => <img key={f} src={`/hw/toggle_${f}.webp`} alt="" draggable={false} style={{ visibility: f === frame ? "visible" : "hidden" }} />)}
      </span>
      <span className={on ? "now" : ""}>{right}</span>
    </button>
  );
}

/** Small slide switch with a lamp. */
export function Slide({ on, onChange, children, label }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode; label?: string }) {
  return (
    <button type="button" className="slide" role="switch" aria-checked={on} aria-label={label}
      onClick={() => {
        controls.sound("slide");
        onChange(!on);
      }}>
      <i className={`lamp ${on ? "on" : ""}`} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/hw/slide_${on ? "on" : "off"}.webp`} alt="" draggable={false} />
      <span>{children}</span>
    </button>
  );
}

"use client";
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { controls } from "@/lib/state/deck";

type Size = "s" | "tr" | "pad" | "split";
const ART: Record<Size, string> = { s: "key_s", tr: "tr", pad: "pad", split: "split" };

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  size: Size;
  /** which baked colour shows when lit */
  tone?: "vocals" | "other" | "bass" | "drums" | "red" | "amber" | "green" | "dim" | "lit";
  lit?: boolean;
  children: ReactNode;
}

/** Every face a key can show. Fetched at the start, or a key would stand blank for a moment when it first lights up. */
const FACES = ["split_off", "split_lit", "tr_off", "tr_green", "tr_amber", "pad_off", "pad_dim", "pad_amber", "key_s_off", "key_s_red", "key_s_vocals", "key_s_other", "key_s_bass", "key_s_drums"];
let faces: HTMLImageElement[] | null = null;
const fetchFaces = () => {
  faces ??= FACES.flatMap((f) => ["up", "dn"].map((d) => {
    const i = new Image();
    i.src = `/hw/${f}_${d}.webp`;
    void i.decode().catch(() => {}); // it is tried again when the key shows it
    return i;
  }));
};

/** A glossy key. Up and down are separate renders, so pressing it really moves it. */
export function Key({ size, tone = "amber", lit = false, children, className = "", onPointerDown, onPointerUp, onClick, ...rest }: Props) {
  // Right after a finger has moved a fader, browsers now and then drop the click of the next tap. So a finger counts when it lifts.
  const lifted = useRef(-1e9);
  const face = lit ? tone : "off";
  useEffect(fetchFaces, []);
  return (
    <button
      type="button"
      className={`key key-${size} ${lit ? "lit" : ""} tone-${tone} ${className}`}
      onPointerDown={(e) => {
        if (e.button === 0) controls.sound("press");
        onPointerDown?.(e);
      }}
      onPointerUp={(e) => {
        controls.sound("release");
        onPointerUp?.(e);
        if (e.pointerType !== "touch") return;
        const r = e.currentTarget.getBoundingClientRect(), slack = 12;
        if (e.clientX < r.left - slack || e.clientX > r.right + slack || e.clientY < r.top - slack || e.clientY > r.bottom + slack) return;
        lifted.current = e.timeStamp;
        onClick?.(e);
      }}
      onClick={(e) => {
        // the same tap's click, if it does come
        if (e.timeStamp - lifted.current > 600) onClick?.(e);
      }}
      {...rest}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="up" src={`/hw/${ART[size]}_${face}_up.webp`} alt="" draggable={false} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="dn" src={`/hw/${ART[size]}_${face}_dn.webp`} alt="" draggable={false} />
      <span className="legend">{children}</span>
    </button>
  );
}

"use client";
import type { ButtonHTMLAttributes, ReactNode } from "react";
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

/** A glossy key. Up and down are separate renders, so pressing it really moves it. */
export function Key({ size, tone = "amber", lit = false, children, className = "", onPointerDown, onPointerUp, ...rest }: Props) {
  const face = lit ? tone : "off";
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

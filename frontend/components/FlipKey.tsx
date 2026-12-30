"use client";
import { useEffect, type RefObject } from "react";
import { flip, stack } from "@/lib/state/stack";
import { useStore } from "@/lib/state/store";
import { useOther } from "./face";

/** Turns the deck over to the other of two songs. */
export function FlipKey({ className = "flatkey", short = false }: { className?: string; short?: boolean }) {
  const other = useOther(), back = useStore(stack, (s) => s.hand === "b");
  if (!other) return null;
  return <button type="button" className={`${className} flipkey`} aria-pressed={back} title={`The faders and the pads go over to the other song (F)`} onClick={flip}>{short ? "FLIP" : `FLIP TO ${other}`}</button>;
}

/** A plate that really turns over: it comes round from its edge with the other song on it. */
export function useTurn(...plates: RefObject<HTMLElement | null>[]) {
  const back = useStore(stack, (s) => s.hand === "b");
  useEffect(() => {
    let was = stack.get().hand;
    const off = stack.subscribe(() => {
      const { hand } = stack.get();
      if (hand === was) return;
      was = hand;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const from = hand === "b" ? -90 : 90;
      for (const p of plates) p.current?.animate([{ transform: `perspective(900px) rotateX(${from}deg)`, filter: "brightness(0.35)" }, { transform: "perspective(900px) rotateX(0)", filter: "none" }], { duration: 300, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.15)" });
    });
    return () => void off();
    // the plates are the same ones for as long as the deck stands
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return back;
}

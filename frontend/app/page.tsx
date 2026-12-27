"use client";
import { useEffect, useSyncExternalStore } from "react";
import { Device } from "@/components/Device";
import { Pocket } from "@/components/Pocket";
import { controls } from "@/lib/state/deck";

const SMALL = "(max-width: 760px), (max-height: 480px) and (pointer: coarse)";
const watch = (f: () => void) => {
  const m = matchMedia(SMALL);
  m.addEventListener("change", f);
  return () => m.removeEventListener("change", f);
};

/** The full deck needs room for hands. A phone gets the pocket version of the same machine. */
export default function Page() {
  const small = useSyncExternalStore(watch, () => matchMedia(SMALL).matches, () => null);
  useEffect(() => {
    void controls.start();
  }, []);
  return small === null ? <main className="table" /> : small ? <Pocket /> : <Device />;
}

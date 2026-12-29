"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Device } from "@/components/Device";
import { Hello } from "@/components/Hello";
import { Pocket } from "@/components/Pocket";
import { controls } from "@/lib/state/deck";

const SMALL = "(max-width: 1000px), (max-height: 480px)";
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
  const input = useRef<HTMLInputElement>(null);
  if (small === null) return <Hello />;
  if (!small) return <Device />;
  // A small window on a computer can split songs like a big one. A phone cannot, so it is not offered there.
  return (
    <>
      <Pocket onLoad={matchMedia("(pointer: fine)").matches ? () => input.current?.click() : undefined} />
      <input ref={input} type="file" multiple accept="audio/*,video/mp4,.flac,.m4a,.opus" hidden aria-label="Choose song files" onChange={(e) => {
        const f = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (f.length) controls.openFiles(f);
      }} />
    </>
  );
}

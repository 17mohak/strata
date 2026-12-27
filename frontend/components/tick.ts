import { useEffect, useRef } from "react";

/** One animation loop for every moving part outside the main screen. */
const jobs = new Set<(now: number, dt: number) => void>();
let raf = 0, last = 0;
function loop(now: number) {
  raf = jobs.size ? requestAnimationFrame(loop) : 0;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  for (const j of jobs) j(now, dt);
}
export function useTick(fn: (now: number, dt: number) => void) {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    const job = (now: number, dt: number) => ref.current(now, dt);
    jobs.add(job);
    raf ||= requestAnimationFrame(loop);
    return () => void jobs.delete(job);
  }, []);
}

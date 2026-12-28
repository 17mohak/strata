/** Without WebGL there is no rock, only the close-up. This keeps its clock. */
import { controls, deck } from "../state/deck.ts";
import type { View } from "./stage.ts";

export class Flat {
  view: View = { t0: 0, t1: 1, play: 0, stack: 0, section: 1, open: 1, fly: 0, lanes: false, project: () => null };
  onFrame: (v: View, dt: number) => void = () => {};
  fps = 60;
  cost = 0;
  lanes = false;
  reach = 10;
  private raf = 0;
  private last = 0;

  constructor() {
    this.raf = requestAnimationFrame(this.frame);
  }
  dispose() {
    cancelAnimationFrame(this.raf);
  }
  grab() {}
  drag() {}
  release() {}
  dolly() {}
  home() {}

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0.016), begun = performance.now(), s = deck.get();
    if (s.view !== "section" || s.fly) deck.set({ view: "section", fly: false }); // the only view there is
    if (now > this.last) this.fps += (1 / dt - this.fps) * 0.05;
    this.last = now;
    this.view.play = controls.position;
    this.onFrame(this.view, dt);
    this.cost += (performance.now() - begun - this.cost) * 0.05;
  };
}

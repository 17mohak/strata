/** What is needed here of an AudioContext. */
type Running = Pick<AudioContext, "state" | "currentTime" | "suspend" | "resume">;
const checking = new WeakSet<Running>();

/**
 * Get a context to sound, or to sound again. A phone call or another app leaves it "interrupted" on an iPhone. It can also say that it
 * runs while its clock stands still, and then it stays silent until it is stopped and started: https://bugs.webkit.org/show_bug.cgi?id=276016
 */
export async function rouse(c: Running, pause = 300) {
  if (c.state === "closed") return;
  if (c.state !== "running") return void c.resume().catch(() => {});
  if (checking.has(c)) return;
  checking.add(c);
  const then = c.currentTime;
  await new Promise((r) => setTimeout(r, pause));
  try {
    if (c.state === "running" && c.currentTime === then) {
      await c.suspend();
      await c.resume();
    }
  } catch {} // it went away meanwhile, or does not answer: the next press tries again
  checking.delete(c);
}

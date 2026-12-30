import assert from "node:assert/strict";
import { test } from "node:test";
import { rouse } from "./awake.ts";

/** A context as Safari behaves: `frozen` says that it runs, and its clock stands still until it was stopped and started. */
function context(state: string, frozen = false) {
  const did: string[] = [], born = performance.now();
  return {
    did, state: state as AudioContextState,
    get currentTime() { return frozen ? 1 : (performance.now() - born) / 1000; },
    async suspend() { did.push("suspend"); this.state = "suspended"; },
    async resume() { did.push("resume"); this.state = "running"; frozen = false; },
  };
}
test("a context that runs is left alone", async () => {
  const c = context("running");
  await rouse(c, 20);
  assert.deepEqual(c.did, []);
});
test("one that was stopped or interrupted is started, a closed one is not", async () => {
  for (const [state, did] of [["suspended", ["resume"]], ["interrupted", ["resume"]], ["closed", []]] as const) {
    const c = context(state);
    await rouse(c, 20);
    assert.deepEqual(c.did, did);
  }
});
test("one that says it runs and stands still is stopped and started once, however often it is asked", async () => {
  const c = context("running", true);
  await Promise.all([rouse(c, 20), rouse(c, 20), rouse(c, 20)]);
  assert.deepEqual(c.did, ["suspend", "resume"]);
  await rouse(c, 20);
  assert.equal(c.did.length, 2);
});

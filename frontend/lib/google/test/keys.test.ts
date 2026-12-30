import assert from "node:assert/strict";
import { test } from "node:test";
import { keys } from "../keys.ts";

const id = "123-abc.apps.googleusercontent.com", secret = "a-secret";

test("both in their places", () => {
  assert.deepEqual(keys({ GOOGLE_CLIENT_ID: ` ${id}\n`, GOOGLE_CLIENT_SECRET: `${secret} ` }), { id, secret });
});
test("off when one is missing, they are swapped or the same one is in both", () => {
  for (const [a, b] of [[id, ""], ["", secret], [secret, id], [secret, secret], [id, id], [undefined, undefined]])
    assert.equal(keys({ GOOGLE_CLIENT_ID: a, GOOGLE_CLIENT_SECRET: b }), undefined);
});

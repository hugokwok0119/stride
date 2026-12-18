import assert from "node:assert/strict";
import test from "node:test";

import { isOperator } from "../lib/operators.ts";

test("isOperator matches a trimmed, case-insensitive comma-separated allowlist", () => {
  assert.equal(isOperator("a@x.com", "a@x.com, b@y.com"), true);
  assert.equal(isOperator("A@X.com", "a@x.com"), true);
  assert.equal(isOperator("c@z.com", "a@x.com"), false);
});

test("isOperator lets nobody in when the list or email is missing", () => {
  assert.equal(isOperator("a@x.com", undefined), false);
  assert.equal(isOperator("a@x.com", ""), false);
  assert.equal(isOperator(null, "a@x.com"), false);
});

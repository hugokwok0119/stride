import assert from "node:assert/strict";
import test from "node:test";

import { explanationCases, explanationVerdict, goalCases, goalOutcome } from "../scripts/ai-eval.mjs";

test("the eval set covers at least 15 goal phrasings and 8 explanations", () => {
  assert.ok(goalCases.length >= 15);
  assert.ok(explanationCases.length >= 8);
});

test("template goals carry no recorded reply and every other goal carries one", () => {
  for (const c of goalCases) assert.equal("reply" in c, c.expected.source !== "template", c.id);
});

test("every recorded reply says whether it was hand-written or came from Gemini", () => {
  for (const c of [...goalCases, ...explanationCases].filter((c) => "reply" in c)) assert.ok(["hand-written", "gemini"].includes(c.source), c.id);
});

test("every recorded goal reply translates to its expected objective or refusal", async () => {
  for (const c of goalCases) assert.deepEqual(await goalOutcome(c), c.expected, c.id);
});

test("the number check agrees with every explanation label except the known failures", () => {
  // A known failure that starts passing means the check improved: drop its knownFailure.
  for (const c of explanationCases) assert.equal(explanationVerdict(c).grounded === c.expected.grounded, !c.knownFailure, c.id);
});

// Scores goal translation and explanation faithfulness on recorded replies; --live asks Gemini again under the daily cap.
// Each reply names its source: "hand-written" replies measure the validators, only "gemini" replies (pasted from a live run) measure the model.
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { AiCapReachedError, budgetStatus, DAILY_AI_LIMIT } from "../lib/ai-budget.ts";
import { allowedNumbers, explainWithGemini, UngroundedExplanationError, ungroundedNumbers } from "../lib/explain.ts";
import { DEFAULT_GEMINI_MODEL } from "../lib/gemini.ts";
import { GoalRefusedError, matchTemplate, parseGoalTranslation, translateWithGemini } from "../lib/goal-translate.ts";
import { TestD1 } from "../tests/test-d1.ts";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../tests/fixtures/ai-eval/${name}`, import.meta.url), "utf8"));
export const goalCases = fixture("goals.json");
export const explanationCases = fixture("explanations.json");

/** The first objective the app would save: a template when one matches, so Gemini is never asked, else the translated reply. */
export async function goalOutcome(c, translate = async (c) => parseGoalTranslation(c.reply, c.text)) {
  try {
    const [{ source, metric, target, distanceMeters, exercise }] = matchTemplate(c.text, null) ?? await translate(c);
    return { source, metric, target, ...(distanceMeters ? { distanceMeters } : {}), ...(exercise ? { exercise } : {}) };
  } catch (error) {
    if (error instanceof GoalRefusedError) return { source: "refusal" };
    throw error;
  }
}

/** The number check's verdict on a recorded explanation. */
export function explanationVerdict(c) {
  return { grounded: ungroundedNumbers(c.reply, allowedNumbers(c.context)).length === 0 };
}

async function recorded() {
  const goals = [];
  for (const c of goalCases) goals.push({ c, got: await goalOutcome(c), want: c.expected });
  return { goals, explanations: explanationCases.map((c) => ({ c, got: explanationVerdict(c), want: c.expected })) };
}

async function live() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error("--live needs GEMINI_API_KEY. Nothing was sent.");
    process.exit(1);
  }
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  // The Worker's D1 is not reachable from Node, so this machine keeps its own budget ledger under the git-ignored .wrangler/.
  mkdirSync(new URL("../.wrangler/", import.meta.url), { recursive: true });
  const db = new TestD1(fileURLToPath(new URL("../.wrangler/ai-eval.sqlite", import.meta.url)));
  const goalJobs = goalCases.filter((c) => !matchTemplate(c.text, null));
  const contextJobs = [...new Map(explanationCases.map((c) => [c.context.sessionId, { id: c.context.sessionId, context: c.context }])).values()];
  // Alternate goals and contexts so a partial budget still samples both.
  const jobs = Array.from({ length: Math.max(goalJobs.length, contextJobs.length) }, (_, i) => [goalJobs[i], contextJobs[i]]).flat().filter(Boolean);
  const { remaining, resetsAt } = await budgetStatus(db);
  console.log(`Live run with ${model}: ${jobs.length} cases need Gemini. They use at most ${Math.min(jobs.length, remaining)} of ${remaining} remaining slots (cap ${DAILY_AI_LIMIT} a UTC day on the local ledger, separate from the deployed cap; resets ${resetsAt}); cached replies use none.`);

  // Prints each raw reply so an approved run can be pasted into the fixtures as "source": "gemini".
  let raw = null;
  const fetchImpl = async (...args) => {
    const response = await fetch(...args);
    const body = await response.clone().json().catch(() => null);
    raw = body?.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? "").join("") ?? null;
    return response;
  };
  const printReply = (job) => {
    let reply = "(cached, not re-sent)";
    if (raw !== null) try { reply = JSON.parse(raw); } catch { reply = raw; }
    console.log(`REPLY ${job.id} ${JSON.stringify("text" in job ? reply : reply?.explanation ?? reply)}`);
    raw = null;
  };

  const goals = [];
  const explanations = [];
  const skipped = [];
  for (const job of [...goalCases.filter((c) => !goalJobs.includes(c)), ...jobs]) {
    try {
      if ("text" in job) {
        const translate = async () => (await translateWithGemini(db, { text: job.text, date: null, consent: true, ownerId: null, apiKey, model, fetchImpl })).objectives;
        goals.push({ c: job, got: await goalOutcome(job, translate), want: job.expected });
        continue;
      }
      // A live reply has no human label, so faithful here means it passed the number check.
      const row = { c: job, got: { grounded: true }, want: { grounded: true } };
      try {
        await explainWithGemini(db, { context: job.context, ownerId: null, apiKey, model, fetchImpl });
      } catch (error) {
        if (!(error instanceof UngroundedExplanationError)) throw error;
        row.got = { grounded: false, numbers: error.numbers };
      }
      explanations.push(row);
    } catch (error) {
      if (error instanceof AiCapReachedError) skipped.push(job.id);
      else ("text" in job ? goals : explanations).push({ c: job, got: { error: error.message }, want: "text" in job ? job.expected : { grounded: true } });
    } finally {
      if (jobs.includes(job) && !skipped.includes(job.id)) printReply(job);
    }
  }
  if (skipped.length) console.log(`Skipped at the daily cap: ${skipped.join(", ")}`);
  return { goals, explanations };
}

/** Prints the scores and every failing case; returns how many failures are not known ones. */
function print(mode, { goals, explanations }) {
  const failed = (rows) => rows.filter((r) => !isDeepStrictEqual(r.got, r.want));
  const score = (rows) => `${rows.length - failed(rows).length}/${rows.length}`;
  const bySource = Object.entries(Object.groupBy(goals, (r) => r.want.source)).map(([source, rows]) => `${source} ${score(rows)}`);
  console.log(`AI eval, ${mode}`);
  console.log(`Goal translation accuracy: ${score(goals)} (${bySource.join(", ")})`);
  console.log(`Explanation faithfulness: ${score(explanations)}`);
  const failures = [...failed(goals), ...failed(explanations)];
  for (const { c, got, want } of failures) {
    console.log(`FAIL ${c.id}${c.knownFailure ? ` (known: ${c.knownFailure})` : ""}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
  return failures.filter((r) => !r.c.knownFailure).length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const isLive = process.argv.includes("--live");
  const recordedFrom = Object.groupBy([...goalCases, ...explanationCases].filter((c) => "reply" in c), (c) => c.source);
  const note = recordedFrom.gemini ? "" : "; no live run recorded yet, so scores measure the validators, not Gemini";
  const mode = isLive ? "live Gemini" : `replies: ${Object.entries(recordedFrom).map(([source, cases]) => `${cases.length} ${source}`).join(", ")}${note}`;
  process.exitCode = print(mode, isLive ? await live() : await recorded()) ? 1 : 0;
}

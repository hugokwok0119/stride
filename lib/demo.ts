import type { ActualInterval, ActualSet, JournalArchive, PlanVersion, PrescriptionSnapshot, ProfileFact, Provenance, WorkoutSession } from "./journal.ts";
import { TEMPLATES, objectiveFact } from "./engine/objectives.ts";
import { applyJournalAction } from "./store.ts";

/** Visitors read this owner's journal; only the seed script writes it. */
export const DEMO_OWNER_ID = "demo";

const DAY_MS = 86_400_000;
const WEEKS = 16;
const TZ = "UTC";

// mulberry32: a fixed seed keeps the athlete identical for the same `now`.
function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const provenance = (recordedAt: string, source: Provenance["source"] = "user"): Provenance =>
  ({ source, kind: source === "import" ? "measured" : "user_reported", sourceName: null, externalId: null, recordedAt });

const fact = (field: string, value: number, unit: string, at: string): ProfileFact => ({
  id: `demo-${field}`, field, value, originalValue: value, normalizedValue: value, originalUnit: unit, normalizedUnit: unit,
  occurredAt: at, timezone: TZ, provenance: provenance(at), verification: "user_confirmed", supersedesId: null, createdAt: at,
});

const set = (reps: number | null, durationSeconds: number | null) =>
  ({ reps, weight: null, weightUnit: null, durationSeconds, distanceMeters: null, restSeconds: 90 });

const PROGRAM: PrescriptionSnapshot = {
  exercises: [
    { id: "pull-up", name: "Pull-up", notes: null, sets: [6, 6, 6].map((reps) => set(reps, null)) },
    { id: "push-up", name: "Push-up", notes: null, sets: [15, 15, 15].map((reps) => set(reps, null)) },
    { id: "squat", name: "Bodyweight squat", notes: null, sets: [20, 20, 20].map((reps) => set(reps, null)) },
    { id: "handstand", name: "Free handstand hold", notes: null, sets: [set(null, 15), set(null, 15), set(null, 15)] },
  ],
  intervals: [],
};

/** A synthetic athlete over the 16 weeks before `now`: runs, one hike, calisthenics, five goals and one plan. */
export function demoArchive(now: Date): JournalArchive {
  const random = prng(20261218);
  const jitter = (spread: number) => (random() - 0.5) * 2 * spread;
  const end = now.getTime();
  const start = end - WEEKS * 7 * DAY_MS;
  const at = (ms: number) => new Date(ms).toISOString();
  const startIso = at(start);
  const sessions: WorkoutSession[] = [];

  const session = (id: string, title: string, ms: number, durationSeconds: number, prescription: PrescriptionSnapshot, planVersionId: string | null, source: Provenance["source"]): WorkoutSession => {
    const startedAt = at(ms);
    return {
      id, title, status: "completed", version: 1, planVersionId, scheduledAt: null, startedAt, completedAt: at(ms + durationSeconds * 1000),
      timezone: TZ, provenance: provenance(startedAt, source), originalPrescription: prescription, revisions: [], actualSets: [], actualIntervals: [], createdAt: startedAt,
    };
  };

  const outing = (id: string, title: string, ms: number, distanceMeters: number, durationSeconds: number, heartRateBpm: number, elevationGainMeters: number) => {
    const s = session(id, title, ms, durationSeconds, { exercises: [], intervals: [{ id: "main", label: title, rounds: 1, workSeconds: null, restSeconds: null, distanceMeters }] }, null, "import");
    const interval: ActualInterval = {
      id: `${id}-main`, sessionId: id, intervalId: "main", round: 1, durationSeconds, distanceMeters, completed: true, notes: null,
      occurredAt: s.completedAt!, timezone: TZ, provenance: provenance(s.completedAt!, "import"), equipment: null, movingSeconds: durationSeconds,
      elapsedSeconds: Math.round(durationSeconds * 1.03), device: "watch", heartRateBpm, heartRateZoneVersion: null, maxHeartRateBpm: heartRateBpm + 18,
      elevationGainMeters, supersedesId: null,
    };
    s.actualIntervals.push(interval);
    sessions.push(s);
  };

  const plan: PlanVersion = { id: "demo-plan-v1", planId: "demo-plan", version: 1, name: "Calisthenics base", prescription: PROGRAM, createdAt: startIso };

  for (let week = 0; week < WEEKS; week++) {
    const monday = start + week * 7 * DAY_MS;
    const fitness = week / (WEEKS - 1);
    // Gaps: a missed run now and then, and a quiet week 9.
    if (week !== 9 && random() > 0.12) {
      const km = 6 + 2 * fitness + jitter(1);
      const pace = 375 - 25 * fitness + jitter(8);
      outing(`demo-run-${week}-a`, "Easy run", monday + DAY_MS + 7 * 3_600_000, Math.round(km * 1000), Math.round(km * pace), Math.round(148 + jitter(4)), Math.round(40 + jitter(20)));
    }
    if (week !== 9 && random() > 0.12) {
      const km = 12 + 12 * fitness + jitter(1.5);
      const pace = 395 - 25 * fitness + jitter(8);
      outing(`demo-run-${week}-b`, "Long run", monday + 5 * DAY_MS + 8 * 3_600_000, Math.round(km * 1000), Math.round(km * pace), Math.round(150 + jitter(4)), Math.round(120 + jitter(50)));
    }
    if (week === 11) outing("demo-hike", "Hill hike", monday + 6 * DAY_MS + 7 * 3_600_000, 14_500, 5.5 * 3600, 124, 1_150);

    for (const [index, day] of (week === 9 ? [] : [0, 3]).entries()) {
      const id = `demo-strength-${week}-${index}`;
      const s = session(id, "Calisthenics", monday + day * DAY_MS + 18 * 3_600_000, 50 * 60, PROGRAM, plan.id, "user");
      for (const exercise of PROGRAM.exercises) {
        exercise.sets.forEach((_, i) => {
          const fatigue = i * (exercise.id === "handstand" ? 2 : 1);
          const reps = exercise.id === "pull-up" ? Math.round(5 + 4 * fitness + jitter(0.6)) - fatigue
            : exercise.id === "push-up" ? Math.round(14 + 8 * fitness + jitter(1)) - fatigue
              : exercise.id === "squat" ? Math.round(20 + 5 * fitness + jitter(1.5)) : null;
          const hold = exercise.id === "handstand" ? Math.max(3, Math.round(6 + 16 * fitness + jitter(2)) - fatigue) : null;
          const occurredAt = at(Date.parse(s.startedAt!) + (exercise.sets.length * PROGRAM.exercises.indexOf(exercise) + i + 1) * 180_000);
          const actual: ActualSet = {
            id: `${id}-${exercise.id}-${i + 1}`, sessionId: id, exerciseId: exercise.id, setNumber: i + 1, reps, weight: null, weightUnit: null,
            durationSeconds: hold, distanceMeters: null, rpe: Math.min(10, 7 + i + Math.round(jitter(0.6))), notes: null, occurredAt, timezone: TZ,
            provenance: provenance(occurredAt), equipment: null, loadBasis: null, heartRateBpm: null, heartRateZoneVersion: null, rpeScale: "0-10", supersedesId: null,
          };
          s.actualSets.push(actual);
        });
      }
      sessions.push(s);
    }
  }

  const goalDate = (weeks: number) => at(end + weeks * 7 * DAY_MS);
  const objectives = [
    TEMPLATES.marathon({ label: "City marathon", date: goalDate(24), target: 4 * 3600 }),
    TEMPLATES.summit_hike({ label: "Mount Fuji climb", date: goalDate(30) }),
    TEMPLATES.max_reps({ label: "12 pull-ups", date: goalDate(16), target: 12, exercise: "pull-up" }),
    TEMPLATES.skill_hold({ label: "30 s handstand", date: null, target: 30, exercise: "handstand" }),
    TEMPLATES.strength_volume({ label: "Overall strength", date: null }),
  ];

  return {
    schemaVersion: 1,
    exportedAt: at(end),
    profileFacts: [
      fact("hr_rest", 54, "bpm", startIso),
      fact("hr_max", 188, "bpm", startIso),
      ...objectives.map((o) => ({ ...objectiveFact(o, startIso), createdAt: startIso })),
    ],
    plans: [plan],
    sessions: sessions.sort((a, b) => a.startedAt!.localeCompare(b.startedAt!)),
    symptoms: [],
    proposals: [],
    coachResponses: [],
  };
}

/** Writes the demo archive for `now` into an empty demo journal through the store's own import. */
export async function importDemo(db: D1Database, now: Date): Promise<void> {
  const preview = await applyJournalAction(db, DEMO_OWNER_ID, { action: "previewImport", mutationId: "demo-preview", archive: demoArchive(now) }) as { previewId: string };
  await applyJournalAction(db, DEMO_OWNER_ID, { action: "commitImport", mutationId: "demo-commit", previewId: preview.previewId });
}

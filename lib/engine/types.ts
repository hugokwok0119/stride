import type { IsoDateTime } from "../journal.ts";

export type ActivityKind = "run" | "hike" | "walk" | "strength" | "ride" | "other";
export type MuscleGroup = "legs" | "push" | "pull" | "core" | "cardio";
export type StrengthGroup = "chest" | "shoulders" | "arms" | "back" | "core" | "legs";

export interface CalisthenicsSet {
  exercise: string;
  reps: number | null;
  holdSeconds: number | null;
  stage: number | null;
  groups: MuscleGroup[];
  /** Logged weight in lb; for an exercise named "assist..." it is the assistance, not added load. */
  loadLb: number | null;
}

export interface Activity {
  id: string;
  date: IsoDateTime;
  kind: ActivityKind;
  durationSeconds: number | null;
  distanceMeters: number | null;
  elevationGainMeters: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  sets: CalisthenicsSet[];
}

/** Explicit Gaussian parameters; sd must be finite and positive. */
export interface NormalPrior {
  mean: number;
  sd: number;
}

/** Nominal 80% display interval; transformed centres can be medians. */
export interface Band {
  mean: number;
  low: number;
  high: number;
}

export interface ForecastPoint {
  date: IsoDateTime;
  band: Band;
}

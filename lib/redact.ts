import type { JournalBootstrap } from "./journal.ts";

export const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Replaces each name with its stand-in, in any case and only as a whole word, so "leg" never touches "legs". One pass,
 * longest name first, so a name inside another or inside a replacement is never replaced twice.
 */
export function redactor(replacements: Array<[name: string, replacement: string]>): (text: string) => string {
  const byName = new Map(replacements.filter(([name]) => name.trim()).map(([name, replacement]) => [name.toLowerCase(), replacement]));
  if (!byName.size) return (text) => text;
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  // Lookarounds, not \b, so a name that starts or ends with punctuation, such as "(fallback for X)", still matches.
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.join("|")})(?![\\p{L}\\p{N}_])`, "giu");
  return (text) => text.replace(pattern, (match) => byName.get(match.toLowerCase()) ?? "a hidden name");
}

/**
 * Symptom names stay off Gemini's free tier (docs/decisions/2026-11-ai-layer.md). Every symptom is hidden, not only those
 * with status "open", because the engine decides "open" from the dates at `now`.
 */
export const symptomNames = (data: JournalBootstrap): Array<[string, string]> => data.symptoms.map((s) => [s.name, "an open symptom"]);

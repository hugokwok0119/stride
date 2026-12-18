// Writes dist/demo-seed.sql: deletes every row for owner "demo", then inserts the synthetic demo journal.
// The rows come from importing demoArchive through the real store into the node:sqlite D1 shim.
import { mkdirSync, writeFileSync } from "node:fs";

import { DEMO_OWNER_ID, importDemo } from "../lib/demo.ts";
import { TestD1 } from "../tests/test-d1.ts";

// Children before parents, as deleteAll orders them; inserts run in reverse.
const TABLES = ["symptom_events", "symptoms", "actual_sets", "actual_intervals", "session_revisions", "sessions", "coach_proposals", "coach_responses", "plan_versions", "profile_facts", "import_previews", "version_claims", "mutations"];
// The import's own bookkeeping: deleted, never seeded.
const NOT_SEEDED = new Set(["import_previews", "mutations"]);
// ai_calls has an owner_id but is the operators' AI usage log, not journal data.
const NOT_JOURNAL = new Set(["ai_calls"]);

const db = new TestD1();
const ownerTables = db.database.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = 'owner_id'").all().map(({ name }) => name);
const missing = ownerTables.filter((table) => !TABLES.includes(table) && !NOT_JOURNAL.has(table));
if (missing.length) throw new Error(`demo-seed does not cover owner tables: ${missing.join(", ")}`);

await importDemo(db, new Date());

const literal = (value) => value === null ? "NULL" : typeof value === "number" || typeof value === "bigint" ? String(value) : `'${String(value).replaceAll("'", "''")}'`;
const lines = TABLES.map((table) => `DELETE FROM ${table} WHERE owner_id = ${literal(DEMO_OWNER_ID)};`);
for (const table of TABLES.toReversed().filter((table) => !NOT_SEEDED.has(table))) {
  for (const row of db.database.prepare(`SELECT * FROM ${table} WHERE owner_id = ? ORDER BY rowid`).all(DEMO_OWNER_ID)) {
    lines.push(`INSERT INTO ${table} (${Object.keys(row).join(",")}) VALUES (${Object.values(row).map(literal).join(",")});`);
  }
}

mkdirSync(new URL("../dist/", import.meta.url), { recursive: true });
writeFileSync(new URL("../dist/demo-seed.sql", import.meta.url), `${lines.join("\n")}\n`);
console.log(`Wrote dist/demo-seed.sql: ${lines.length} statements.`);

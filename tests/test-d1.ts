import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

class TestStatement {
  private readonly database: DatabaseSync;
  private readonly sql: string;
  private readonly values: SQLInputValue[];
  constructor(database: DatabaseSync, sql: string, values: SQLInputValue[] = []) {
    this.database = database;
    this.sql = sql;
    this.values = values;
  }
  bind(...values: SQLInputValue[]) { return new TestStatement(this.database, this.sql, values); }
  async first<T>() { return (this.database.prepare(this.sql).get(...this.values) as T | undefined) ?? null; }
  async all<T>() { return { results: this.database.prepare(this.sql).all(...this.values) as T[] }; }
  async run() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
  }
}

export class TestD1 {
  readonly database: DatabaseSync;
  beforeBatch: (() => void) | null = null;
  constructor(path = ":memory:") {
    this.database = new DatabaseSync(path);
    this.database.exec("PRAGMA foreign_keys = ON;");
    // shortcut: a file database is migrated only when empty, so delete the file after a new migration.
    if (this.database.prepare("SELECT 1 FROM sqlite_master").get()) return;
    const migrationDirectory = new URL("../drizzle/", import.meta.url);
    for (const file of readdirSync(migrationDirectory).filter((name) => name.endsWith(".sql")).sort()) {
      this.database.exec(readFileSync(new URL(file, migrationDirectory), "utf8").replaceAll("--> statement-breakpoint", ""));
    }
  }
  prepare(sql: string) { return new TestStatement(this.database, sql); }
  async batch(statements: TestStatement[]) {
    const beforeBatch = this.beforeBatch;
    this.beforeBatch = null;
    beforeBatch?.();
    this.database.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

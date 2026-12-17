import { splitStatements, toPositional, type Db, type Params, type RunResult, type Stmt } from './db';

// The few D1 types we use, declared here so the project does not pull in the whole workers type package.
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number; last_row_id: number } }>;
}
export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(stmts: D1PreparedStatement[]): Promise<unknown>;
}

/** Cloudflare D1 adapter. D1 batch() runs as one transaction, which is what Db.batch promises. */
export class D1Db implements Db {
  constructor(private readonly d1: D1Database) {}

  private prepare(sql: string, params?: Params) {
    const q = toPositional(sql, params);
    return this.d1.prepare(q.sql).bind(...q.args);
  }

  async all<T>(sql: string, params?: Params): Promise<T[]> {
    return (await this.prepare(sql, params).all<T>()).results;
  }

  async first<T>(sql: string, params?: Params): Promise<T | null> {
    return this.prepare(sql, params).first<T>();
  }

  async run(sql: string, params?: Params): Promise<RunResult> {
    const r = await this.prepare(sql, params).run();
    return { changes: r.meta.changes, lastRowId: r.meta.last_row_id };
  }

  async batch(stmts: Stmt[]): Promise<void> {
    if (stmts.length === 0) return;
    await this.d1.batch(stmts.map((s) => this.prepare(s.sql, s.params)));
  }

  async exec(sql: string): Promise<void> {
    await this.batch(splitStatements(sql).map((s) => ({ sql: s })));
  }
}

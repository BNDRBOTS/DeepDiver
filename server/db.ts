/**
 * Database bootstrap.
 *
 * Two backing stores, one Drizzle interface:
 *   - DATABASE_URL=postgres://…  → node-postgres pool (Neon, Docker, RDS, …)
 *   - DATABASE_URL unset         → embedded PGlite persisted under ./data/pglite
 *
 * Both are real Postgres (PGlite is Postgres compiled to wasm), so the same
 * DDL, triggers and queries run in production, development and tests.
 */
import fs from "node:fs";
import path from "node:path";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import pg from "pg";
import * as schema from "@shared/schema";
import { SCHEMA_SQL, TRIGGERS_SQL } from "./migrations";

export type Db = ReturnType<typeof drizzlePg<typeof schema>>;
export type Queryable = Pick<Db, "execute">;

export interface DbHandle {
  db: Db;
  driver: "postgres" | "pglite";
  /** Underlying node-postgres pool (postgres driver only) — legacy export name. */
  pool: pg.Pool | null;
  /** Run raw SQL; used by migrations and transactional helpers. */
  exec(sql: string): Promise<void>;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function buildPostgresHandle(connectionString: string): DbHandle {
  const pool = new pg.Pool({ connectionString, max: 10 });
  const db = drizzlePg(pool, { schema }) as unknown as Db;
  return {
    db,
    driver: "postgres",
    pool,
    async exec(sql) {
      await pool.query(sql);
    },
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await pool.query(sql, params);
      return result.rows as T[];
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx = drizzlePg(client as unknown as pg.Pool, { schema }) as unknown as Db;
        const out = await fn(tx);
        await client.query("COMMIT");
        return out;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

async function buildPgliteHandle(dataDir: string): Promise<DbHandle> {
  const { PGlite } = await import("@electric-sql/pglite");
  fs.mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  await client.waitReady;
  const db = drizzlePglite(client, { schema }) as unknown as Db;
  return {
    db,
    driver: "pglite",
    pool: null,
    async exec(sql) {
      await client.exec(sql);
    },
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await client.query<T>(sql, params);
      return result.rows as T[];
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>) {
      return client.transaction(async (t) => {
        const tx = drizzlePglite(t as never, { schema }) as unknown as Db;
        return fn(tx);
      }) as Promise<T>;
    },
    async close() {
      await client.close();
    },
  };
}

/**
 * Apply schema + triggers idempotently. Safe to call on every boot.
 */
export async function migrate(handle: DbHandle): Promise<void> {
  await handle.exec(SCHEMA_SQL);
  await handle.exec(TRIGGERS_SQL);
}

export interface InitDatabaseOptions {
  dataDir?: string;
  databaseUrl?: string;
  /**
   * When false, skip the process-wide singleton cache. Tests that boot
   * multiple isolated databases in one process must pass false, and close the
   * handle they receive.
   */
  singleton?: boolean;
}

let activeHandle: DbHandle | null = null;

export async function initDatabase(options: InitDatabaseOptions = {}): Promise<DbHandle> {
  const useSingleton = options.singleton !== false;
  if (useSingleton && activeHandle) return activeHandle;
  const url = options.databaseUrl ?? process.env.DATABASE_URL?.trim();
  const dataDir = options.dataDir ?? process.env.PGLITE_DATA_DIR ?? path.join(process.cwd(), "data", "pglite");
  const handle = url ? buildPostgresHandle(url) : await buildPgliteHandle(dataDir);
  await migrate(handle);
  if (useSingleton) activeHandle = handle;
  return handle;
}

export function getDbHandle(): DbHandle {
  if (!activeHandle) throw new Error("Database not initialized — call initDatabase() first");
  return activeHandle;
}

export async function closeDatabase(handle?: DbHandle): Promise<void> {
  if (handle) {
    await handle.close();
    if (activeHandle === handle) activeHandle = null;
    return;
  }
  if (activeHandle) {
    await activeHandle.close();
    activeHandle = null;
  }
}

/* ── Legacy compatibility exports ─────────────────────────────────────────────
 * The original module exported a process-wide `pool` and `db`. Both are kept
 * as lazy getters over the active handle (null/undefined until initDatabase()
 * has run), so legacy import paths keep working while tests continue to use
 * isolated handles returned by initDatabase({ singleton: false }).
 */
export const pool: pg.Pool | null = new Proxy({} as pg.Pool, {
  get(_target, prop) {
    const handle = activeHandle;
    const p = handle?.pool ?? null;
    if (!p) throw new Error("Database pool not initialized — call initDatabase() first");
    const value = (p as unknown as Record<PropertyKey, unknown>)[prop];
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(p) : value;
  },
});

export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    if (!activeHandle) throw new Error("Database not initialized — call initDatabase() first");
    const value = (activeHandle.db as unknown as Record<PropertyKey, unknown>)[prop];
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(activeHandle.db) : value;
  },
});

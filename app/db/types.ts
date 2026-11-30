import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type * as schema from "./schema";

// The database types domain modules take, so tests can hand in an in-memory
// database. Types only: importing this never opens a connection.

export type Db = BetterSQLite3Database<typeof schema>;

/** The handle inside `db.transaction(...)`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Either, for reads that can run inside or outside a transaction. */
export type Queryable = Db | Tx;

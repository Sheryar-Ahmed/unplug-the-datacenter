import { openDatabase, query } from "./database.ts";

/**
 * Creates the table. It runs once, before the shop starts. The shop never does
 * this itself: after somebody deleted the table, a restarted shop would quietly
 * create an empty one, and nobody would notice that all orders are gone.
 */
const pool = openDatabase();
await query(pool, "CREATE TABLE IF NOT EXISTS orders (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now())");
await pool.end();
console.log("the table is ready");

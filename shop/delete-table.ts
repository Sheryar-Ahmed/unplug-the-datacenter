import { openDatabase, query } from "./database.ts";

/** The mistake: somebody deletes all orders. Prints the moment right before it. */
const pool = openDatabase();
const [row] = await query<{ moment: Date }>(pool, "SELECT clock_timestamp() AS moment");
await query(pool, "DROP TABLE orders");
await pool.end();
console.log(`deleted right after ${row!.moment.toISOString()}`);

import { readFileSync } from "node:fs";
import pg from "pg";

/** Nobody waits longer than this for the database. */
export const DATABASE_MS = 2000;

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};

export function openDatabase(): pg.Pool {
  const ca = process.env["DB_CA_FILE"];
  const pool = new pg.Pool({
    host: need("DB_HOST"),
    port: Number(process.env["DB_PORT"] ?? 5432),
    user: need("DB_USER"),
    password: need("DB_PASSWORD"),
    database: need("DB_NAME"),
    ...(ca ? { ssl: { ca: readFileSync(ca, "utf8") } } : {}),
    max: 10,
    connectionTimeoutMillis: DATABASE_MS,
    query_timeout: DATABASE_MS,
  });
  // A connection that breaks while nobody uses it must not stop the shop.
  pool.on("error", (error) => console.error(`lost a connection: ${error.message}`));
  return pool;
}

/**
 * Runs one query. After any error the connection is thrown away: when a standby
 * takes over, old connections still point to the dead database.
 */
export async function query<Row extends pg.QueryResultRow>(pool: pg.Pool, sql: string, values: unknown[] = []): Promise<Row[]> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query<Row>(sql, values);
    client.release();
    return rows;
  } catch (error) {
    client.release(true);
    throw error;
  }
}

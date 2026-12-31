import http from "node:http";
import { openDatabase, query } from "./database.ts";

/**
 * The shop: POST /orders/<id>, GET /orders?after=<id>,
 * GET /health, and GET /database: the address of the main database right now.
 */
const PAGE = 1000;
const pool = openDatabase();

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://shop");
  const answer = (status: number, body: unknown): void => {
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  };
  try {
    // Only says that this copy runs. If it asked the database, a database
    // problem would make AWS replace healthy copies of the shop as well.
    if (url.pathname === "/health") return answer(200, "ok");

    const id = /^\/orders\/([\w-]{1,64})$/.exec(url.pathname)?.[1];
    if (request.method === "POST" && id) {
      await query(pool, "INSERT INTO orders (id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
      // Postgres has written it down, so we may say it.
      return answer(201, "thank you");
    }
    if (request.method === "GET" && url.pathname === "/orders") {
      const rows = await query<{ id: string }>(pool, "SELECT id FROM orders WHERE id > $1 ORDER BY id LIMIT $2", [url.searchParams.get("after") ?? "", PAGE]);
      return answer(200, rows.map((row) => row.id));
    }
    if (request.method === "GET" && url.pathname === "/database") {
      const [row] = await query<{ address: string }>(pool, "SELECT host(inet_server_addr()) AS address");
      return answer(200, row?.address);
    }
    answer(404, "not found");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    answer(503, "please try again later");
  }
});
server.listen(Number(process.env["PORT"] ?? 8080));

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
});

import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { after, before, beforeEach, test } from "node:test";
import pg from "pg";
import { ask, placeOrder, savedOrders } from "../customers/order.ts";

/** Needs a Postgres that may be broken: DB_HOST, DB_USER, DB_PASSWORD and DB_NAME. */
const SHOP = "http://127.0.0.1:18080";
const WIRE_PORT = 15432;

/** The network between the shop and the database. It can go dark without a word. */
class Wire {
  dark = false;
  private readonly server = net.createServer((shop) => {
    const database = net.connect(Number(process.env["DB_PORT"] ?? 5432), process.env["DB_HOST"]);
    const pass = (from: net.Socket, to: net.Socket): void => {
      from.on("data", (data) => void (this.dark || to.write(data)));
      from.on("close", () => to.destroy()).on("error", () => to.destroy());
    };
    pass(shop, database);
    pass(database, shop);
  });
  start = (): Promise<void> => new Promise((resolve) => this.server.listen(WIRE_PORT, "127.0.0.1", resolve));
  stop = (): void => void this.server.close();
}

const wire = new Wire();
const admin = new pg.Client({ host: process.env["DB_HOST"], port: Number(process.env["DB_PORT"] ?? 5432), user: process.env["DB_USER"], password: process.env["DB_PASSWORD"], database: process.env["DB_NAME"] });
let shop: ChildProcess;
let orders = 0;
const order = (): Promise<boolean> => placeOrder(SHOP, `test-${process.pid}-${orders++}`);

async function works(): Promise<void> {
  for (let tries = 0; tries < 50; tries++) {
    if (await order()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail("the shop did not come back");
}
const createTable = (): Promise<unknown> =>
  new Promise((resolve, reject) =>
    spawn(process.execPath, ["shop/setup.ts"], { stdio: "inherit" }).on("exit", (code) => (code === 0 ? resolve(0) : reject(new Error("setup failed")))),
  );

before(async () => {
  await admin.connect();
  await admin.query("DROP TABLE IF EXISTS orders");
  await createTable();
  await wire.start();
  shop = spawn(process.execPath, ["shop/server.ts"], { env: { ...process.env, DB_HOST: "127.0.0.1", DB_PORT: String(WIRE_PORT), PORT: "18080" }, stdio: "inherit" });
});
beforeEach(works);
after(async () => {
  shop?.kill("SIGKILL");
  wire.stop();
  await admin.end();
});

test("an order that was thanked for is saved, and the same order twice is saved once", async () => {
  assert.equal(await placeOrder(SHOP, "twice"), true);
  assert.equal(await placeOrder(SHOP, "twice"), true);
  assert.ok((await savedOrders(SHOP)).has("twice"));
  const { rows } = await admin.query("SELECT count(*)::int AS n FROM orders WHERE id = 'twice'");
  assert.equal(rows[0].n, 1);
});

test("the list has every order, also over several pages", async () => {
  await admin.query("INSERT INTO orders (id) SELECT 'page-' || lpad(n::text, 5, '0') FROM generate_series(1, 2500) n");
  const saved = await savedOrders(SHOP);
  assert.equal([...saved].filter((id) => id.startsWith("page-")).length, 2500);
});

test("the shop comes back after the database closes every connection", async () => {
  await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND backend_type = 'client backend'");
  await works();
});

test("a silent network does not hang the shop, and it comes back by itself", async () => {
  wire.dark = true;
  const begin = performance.now();
  const answers = await Promise.all(Array.from({ length: 30 }, order));
  assert.ok(answers.every((thanked) => !thanked), "nobody may be thanked without the database");
  assert.ok(performance.now() - begin < 6000);
  assert.equal((await fetch(`${SHOP}/health`)).status, 200, "the copy itself is healthy");
  wire.dark = false;
  await works();
});

test("a deleted table means errors, not an empty new table", async () => {
  await admin.query("ALTER TABLE orders RENAME TO backup");
  try {
    assert.equal(await order(), false);
    const { rows } = await admin.query("SELECT to_regclass('orders') AS found");
    assert.equal(rows[0].found, null);
  } finally {
    await admin.query("ALTER TABLE backup RENAME TO orders");
  }
  await works();
});

test("the shop knows the address of its main database", async () => {
  assert.match(await ask<string>(`${SHOP}/database`), /^\d+\.\d+\.\d+\.\d+$/);
});

test("the mistake deletes the table and says when", async () => {
  const before = Date.now();
  const output = execFileSync(process.execPath, ["shop/delete-table.ts"], { encoding: "utf8" });
  const moment = Date.parse(/^deleted right after (\S+)$/m.exec(output)![1]!);
  assert.ok(Math.abs(moment - before) < 10_000);
  assert.equal(await order(), false);
  await createTable();
  await works();
});

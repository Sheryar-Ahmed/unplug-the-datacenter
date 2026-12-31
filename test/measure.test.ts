import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Run } from "../experiment/claims.ts";
import { during, quiet } from "../experiment/measure.ts";
import { isOld, newName, readName } from "../experiment/names.ts";
import { report } from "../experiment/report.ts";

/** A pretend shop that we can break. */
let open = true;
const saved = new Set<string>();
const server = http.createServer((request, response) => {
  const url = new URL(request.url!, "http://shop");
  if (request.method === "POST") {
    if (open) saved.add(url.pathname.split("/").at(-1)!);
    return void response.writeHead(open ? 201 : 503).end();
  }
  const from = url.searchParams.get("after")!;
  response.end(JSON.stringify([...saved].sort().filter((id) => id > from).slice(0, 7)));
});
let shop = "";
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  shop = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

test("a quiet time has no failed and no lost orders", async () => {
  const { counted } = await quiet(shop, 1);
  assert.equal(counted.orders, 10);
  assert.equal(counted.failed + counted.lost, 0);
});

test("customers keep ordering until the shop is back, and we see what was lost", async () => {
  const { counted, orders } = await during(shop, async () => {
    saved.delete([...saved].at(-1)!);
    open = false;
    await sleep(2000);
    open = true;
  }, { eventAt: 1, atLeast: 1, atMost: 20, healthy: 1 });
  assert.equal(counted.lost, 1);
  assert.ok(counted.failed >= 17 && counted.failed <= 23, `${counted.failed} failed`);
  assert.ok(orders.at(-1)!.due >= 3.8, "stopped too early");
});

test("a shop that never comes back is an error", async () => {
  open = false;
  await assert.rejects(during(shop, async () => {}, { eventAt: 0, atLeast: 1, atMost: 2, healthy: 1 }), /did not come back/);
  open = true;
});

test("a problem with the event stops the test at once", async () => {
  const start = performance.now();
  await assert.rejects(during(shop, async () => Promise.reject(new Error("AWS said no")), { eventAt: 0.5, atLeast: 5, atMost: 9 }), /AWS said no/);
  assert.ok(performance.now() - start < 2000);
});

test("a name tells how old a run is", () => {
  const started = new Date("2027-01-01T10:00:00Z");
  const name = newName(3, 2, started);
  const parts = readName(name)!;
  assert.deepEqual(parts, { setup: 3, run: name.slice(6), started });
  assert.match(parts.run, /^[a-z0-9]{1,12}$/, "Terraform accepts it");
  assert.equal(isOld(parts, 3, new Date("2027-01-01T12:59:59Z")), false);
  assert.equal(isOld(parts, 3, new Date("2027-01-01T13:00:00Z")), true);
  for (const wrong of ["utd-5-t7zq2k1", "production", "utd-3-t7zq2k1-restored", ""]) assert.equal(readName(wrong), undefined);
});

test("the report shows the range, and leaves out runs that do not count", () => {
  const run = (repeat: number, offlineSeconds: number, why?: string): Run & { why?: string } => ({ setup: 3, event: "dark-zone", repeat, orders: 1, failed: 0, offlineSeconds, lost: 0, savedAnyway: 0, latestStart: 0, ...(why ? { why } : {}) });
  const text = report([run(1, 45), run(2, 90), run(3, 999, "the orders were sent too late")]);
  assert.match(text, /\| dark-zone \| not run \| not run \| 45 s to 1\.5 min \| not run \|/);
  assert.match(text, /2 runs count, 1 thrown away/);
  assert.match(text, /repeat 3: the orders were sent too late/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { count, type Order } from "../customers/count.ts";
import { checkClaims, EVENTS, SETUPS, whyNot, type Event, type Run, type Setup } from "../experiment/claims.ts";

const order = (n: number, thanked: boolean, late = 0): Order => ({ id: `o${n}`, due: n / 10, sent: n / 10 + late, thanked });

test("counts failed, lost and offline", () => {
  // Second 0 is fine, in second 1 half of the orders fail, in second 2 only one does.
  const orders = Array.from({ length: 30 }, (_, n) => order(n, !((n >= 10 && n < 15) || n === 20)));
  const saved = new Set(orders.filter(({ thanked, id }) => thanked && id !== "o3").map(({ id }) => id)).add("o12");
  assert.deepEqual(count(orders, saved), { orders: 30, failed: 6, offlineSeconds: 1, lost: 1, savedAnyway: 1, latestStart: 0 });
});

test("sees when the customers were late", () => {
  assert.ok(Math.abs(count([order(0, true), order(1, true, 0.7)], new Set(["o0", "o1"])).latestStart - 0.7) < 1e-9);
});

const run = (setup: Setup, event: Event, values: Partial<Run> = {}): Run => ({
  setup, event, repeat: 1, orders: 100, failed: 0, offlineSeconds: 0, lost: 0, savedAnyway: 0, latestStart: 0, ...values,
});
/** Seconds offline as the plan predicts them. */
const PREDICTED: Record<Event, readonly number[]> = {
  nothing: [0, 0, 0, 0],
  "app-crash": [90, 2, 2, 2],
  "database-restart": [60, 60, 90, 30],
  "dark-zone": [300, 300, 120, 30],
  "table-deleted": [1800, 1800, 1800, 1800],
};
const predicted = EVENTS.flatMap((event) => SETUPS.map((setup, i) => run(setup, event, { offlineSeconds: PREDICTED[event][i]! })));
const verdicts = (runs: readonly Run[]): string[] => checkClaims(runs).map(({ verdict }) => verdict);

test("all claims hold if the predictions are right", () => {
  assert.deepEqual(verdicts(predicted), Array(5).fill("yes"));
});
test("one bad run breaks a claim", () => {
  assert.deepEqual(verdicts([...predicted, run(3, "dark-zone", { repeat: 2, offlineSeconds: 300, lost: 1 })]), ["yes", "no", "yes", "no", "yes"]);
});
test("a claim without all its runs is not proven", () => {
  assert.deepEqual(verdicts(predicted.filter(({ setup }) => setup !== 4)), ["yes", "not run", "not run", "not run", "not run"]);
  assert.deepEqual(verdicts([]), Array(5).fill("not run"));
});
test("runs that do not count", () => {
  const fine = run(1, "nothing");
  assert.equal(whyNot(run(1, "app-crash", { failed: 50 }), fine), undefined);
  assert.match(whyNot(run(1, "app-crash"), run(1, "nothing", { failed: 1 }))!, /already failed/);
  assert.match(whyNot(run(1, "app-crash", { latestStart: 0.6 }), fine)!, /too late/);
});

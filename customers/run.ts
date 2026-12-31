import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { count, type Order } from "./count.ts";
import { placeOrder, savedOrders } from "./order.ts";

/**
 * Sends orders at a steady pace and counts what happened to them.
 *
 *   node customers/run.ts --shop http://127.0.0.1:8080 --seconds 60 --output results/try.json
 */
const { values } = parseArgs({
  options: {
    shop: { type: "string", default: "http://127.0.0.1:8080" },
    seconds: { type: "string", default: "60" },
    "per-second": { type: "string", default: "10" },
    output: { type: "string" },
  },
});
const seconds = Number(values.seconds);
const perSecond = Number(values["per-second"]);
if (!(seconds > 0 && perSecond > 0)) throw new Error("--seconds and --per-second must be more than 0");

const test = Date.now().toString(36);
const start = performance.now();
const now = (): number => (performance.now() - start) / 1000;

const orders = await Promise.all(
  Array.from({ length: Math.round(seconds * perSecond) }, async (_, n): Promise<Order> => {
    const due = n / perSecond;
    await sleep(Math.max(0, (due - now()) * 1000));
    const sent = now();
    const id = `${test}-${String(n).padStart(7, "0")}`;
    return { id, due, sent, thanked: await placeOrder(values.shop, id) };
  }),
);
const counted = count(orders, await savedOrders(values.shop));
if (values.output) writeFileSync(values.output, `${JSON.stringify({ ...counted, list: orders })}\n`);
console.log(JSON.stringify(counted, null, 2));

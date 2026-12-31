import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { count } from "./count.ts";
import { savedOrders } from "./order.ts";
import { sendOrders } from "./send.ts";

/**
 * Sends orders at a steady pace and counts what happened to them.
 *
 *   node customers/run.ts --shop http://127.0.0.1:8080 --seconds 60 --output try.json
 */
const { values } = parseArgs({
  options: {
    shop: { type: "string", default: "http://127.0.0.1:8080" },
    seconds: { type: "string", default: "60" },
    output: { type: "string" },
  },
});
const length = Number(values.seconds);
if (!(length > 0)) throw new Error("--seconds must be more than 0");

const { test, orders } = await sendOrders(values.shop, (seconds) => seconds >= length);
const counted = count(orders, await savedOrders(values.shop, `${test}-`));
if (values.output) writeFileSync(values.output, `${JSON.stringify({ ...counted, list: orders })}\n`);
console.log(JSON.stringify(counted, null, 2));

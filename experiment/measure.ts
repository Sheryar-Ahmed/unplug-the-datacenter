import { setTimeout as sleep } from "node:timers/promises";
import { count, type Counted, type Order } from "../customers/count.ts";
import { savedOrders } from "../customers/order.ts";
import { sendOrders } from "../customers/send.ts";

export interface Measured {
  counted: Counted;
  orders: Order[];
  /** When the event started, in seconds. */
  eventAt?: number;
}

/** Customers order for a fixed time and nothing happens. */
export async function quiet(shop: string, length: number): Promise<Measured> {
  const { test, orders } = await sendOrders(shop, (seconds) => seconds >= length);
  return { counted: count(orders, await savedOrders(shop, `${test}-`)), orders };
}

/**
 * Customers order while something happens. They stop when it is over and no order
 * has failed for a while. If the shop never comes back, this is an error.
 */
export async function during(
  shop: string,
  happen: () => Promise<void>,
  { eventAt = 20, atLeast, atMost, healthy = 30 }: { eventAt?: number; atLeast: number; atMost: number; healthy?: number },
): Promise<Measured> {
  let over = false;
  let problem: unknown;
  const event = sleep(eventAt * 1000).then(happen).then(() => void (over = true), (error) => void (problem = error ?? new Error("unknown")));

  let late = false;
  const { test, orders } = await sendOrders(shop, (seconds, healthySeconds) => {
    if (problem || (over && seconds >= atLeast && healthySeconds >= healthy)) return true;
    return (late = seconds >= atMost);
  });
  if (problem) throw problem;
  if (late) throw new Error(`the shop did not come back within ${Math.round(atMost / 60)} minutes`);
  await event;
  return { counted: count(orders, await savedOrders(shop, `${test}-`)), orders, eventAt };
}

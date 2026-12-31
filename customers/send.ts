import { setTimeout as sleep } from "node:timers/promises";
import type { Order } from "./count.ts";
import { placeOrder } from "./order.ts";

export const PER_SECOND = 10;

/**
 * Sends orders at a steady pace until `enough` says so. It gets the seconds since
 * the start, and the seconds since the last order that failed.
 */
export async function sendOrders(
  shop: string,
  enough: (seconds: number, healthySeconds: number) => boolean,
  perSecond = PER_SECOND,
): Promise<{ test: string; orders: Order[] }> {
  const test = Date.now().toString(36);
  const start = performance.now();
  const now = (): number => (performance.now() - start) / 1000;
  let lastFailure = 0;

  const orders: Promise<Order>[] = [];
  for (let n = 0; ; n++) {
    const due = n / perSecond;
    await sleep(Math.max(0, (due - now()) * 1000));
    // A timer may ring a tiny bit too early.
    if (enough(Math.max(due, now()), now() - lastFailure)) break;
    const sent = now();
    const id = `${test}-${String(n).padStart(7, "0")}`;
    orders.push(
      placeOrder(shop, id).then((thanked) => {
        if (!thanked) lastFailure = now();
        return { id, due, sent, thanked };
      }),
    );
  }
  return { test, orders: await Promise.all(orders) };
}

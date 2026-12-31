import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

/** A customer gives up after this. */
export const PATIENCE_MS = 5000;

/**
 * Places one order on a new connection. Node asks for the shop's addresses every
 * time and tries the next one if the first does not answer, like a browser does.
 */
export function placeOrder(shop: string, id: string): Promise<boolean> {
  return new Promise((resolve) => {
    const request = http.request(
      `${shop}/orders/${id}`,
      { method: "POST", agent: false, signal: AbortSignal.timeout(PATIENCE_MS) },
      (response) => {
        response.resume().on("error", () => resolve(false)).on("end", () => resolve(response.statusCode === 201));
      },
    );
    request.on("error", () => resolve(false)).end();
  });
}

/** The numbers of all saved orders that come after `after`. */
export async function savedOrders(shop: string, after = ""): Promise<Set<string>> {
  const all = new Set<string>();
  for (;;) {
    const page = await ask<string[]>(`${shop}/orders?after=${after}`);
    if (page.length === 0) return all;
    page.forEach((id) => all.add(id));
    after = page.at(-1)!;
  }
}

/** Reads something from the shop. One bad moment must not spoil a long test, so it tries five times. */
export async function ask<T>(url: string): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(PATIENCE_MS) });
      if (!response.ok) throw new Error(`${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      if (tries === 5) throw new Error(`the shop does not answer ${new URL(url).pathname}`, { cause: error });
      await sleep(1000);
    }
  }
}

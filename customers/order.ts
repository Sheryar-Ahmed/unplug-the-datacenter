import http from "node:http";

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

/** All order numbers the shop has saved. */
export async function savedOrders(shop: string): Promise<Set<string>> {
  const all = new Set<string>();
  for (let after = ""; ; ) {
    const response = await fetch(`${shop}/orders?after=${after}`);
    if (!response.ok) throw new Error(`the shop cannot list its orders: ${response.status}`);
    const page = (await response.json()) as string[];
    if (page.length === 0) return all;
    page.forEach((id) => all.add(id));
    after = page.at(-1)!;
  }
}

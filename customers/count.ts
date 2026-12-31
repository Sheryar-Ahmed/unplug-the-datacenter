/** One order, as the customer saw it. Times are in seconds after the start. */
export interface Order {
  id: string;
  due: number;
  sent: number;
  /** The shop said "thank you". */
  thanked: boolean;
}

export interface Counted {
  orders: number;
  failed: number;
  /** Seconds in which at least half of the orders failed. */
  offlineSeconds: number;
  /** Thanked for, but not in the database. */
  lost: number;
  /** The customer saw an error, but the order was saved anyway. */
  savedAnyway: number;
  /** The biggest delay before an order was sent. */
  latestStart: number;
}

export function count(orders: readonly Order[], saved: ReadonlySet<string>): Counted {
  const seconds = new Map<number, { all: number; failed: number }>();
  for (const { due, thanked } of orders) {
    const second = seconds.get(Math.floor(due)) ?? { all: 0, failed: 0 };
    second.all++;
    if (!thanked) second.failed++;
    seconds.set(Math.floor(due), second);
  }
  return {
    orders: orders.length,
    failed: orders.filter(({ thanked }) => !thanked).length,
    offlineSeconds: [...seconds.values()].filter(({ all, failed }) => failed * 2 >= all).length,
    lost: orders.filter(({ id, thanked }) => thanked && !saved.has(id)).length,
    savedAnyway: orders.filter(({ id, thanked }) => !thanked && saved.has(id)).length,
    latestStart: orders.reduce((latest, { due, sent }) => Math.max(latest, sent - due), 0),
  };
}

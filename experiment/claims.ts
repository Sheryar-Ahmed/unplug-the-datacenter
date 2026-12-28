import type { Counted } from "../customers/count.ts";

export const SETUPS = [1, 2, 3, 4] as const;
export type Setup = (typeof SETUPS)[number];
export const EVENTS = ["nothing", "app-crash", "database-restart", "dark-zone", "table-deleted"] as const;
export type Event = (typeof EVENTS)[number];

export interface Run extends Counted {
  setup: Setup;
  event: Event;
  repeat: number;
}

interface Claim {
  text: string;
  needs: readonly (readonly [Setup, Event])[];
  /** Must be true for every run of these setups and events. */
  holds: (run: Run) => boolean;
}
const all = (setups: readonly Setup[], events: readonly Event[]): [Setup, Event][] =>
  setups.flatMap((setup) => events.map((event): [Setup, Event] => [setup, event]));

/** The claims and limits in docs/plan.md. */
export const CLAIMS: readonly Claim[] = [
  { text: "Two app copies with one database is not high availability", needs: all([2], ["dark-zone"]), holds: (run) => run.offlineSeconds >= 240 },
  { text: "A standby database is what gets you through", needs: all([3, 4], ["dark-zone"]), holds: (run) => run.offlineSeconds < 210 },
  { text: "Money does not protect you from a deleted table", needs: all(SETUPS, ["table-deleted"]), holds: (run) => run.offlineSeconds > 600 },
  { text: "\"Thank you\" means saved", needs: all(SETUPS, ["app-crash", "database-restart", "dark-zone"]), holds: (run) => run.lost === 0 },
  { text: "A second app copy hides a crash", needs: all(SETUPS, ["app-crash"]), holds: (run) => (run.setup === 1 ? run.offlineSeconds >= 30 : run.offlineSeconds < 10) },
];

const LATE_SECONDS = 0.5;

/** Why a run does not count, or undefined if it does. `control` is the run without an event before it. */
export function whyNot(run: Run, control: Run): string | undefined {
  if (control.failed > 0 || control.lost > 0) return "orders already failed before anything happened";
  if (Math.max(run.latestStart, control.latestStart) > LATE_SECONDS) return "the orders were sent too late";
  return undefined;
}

/** "not run" is never "yes". */
export function checkClaims(runs: readonly Run[]): { text: string; verdict: "yes" | "no" | "not run" }[] {
  return CLAIMS.map(({ text, needs, holds }) => {
    const found = needs.map(([setup, event]) => runs.filter((run) => run.setup === setup && run.event === event));
    if (found.flat().some((run) => !holds(run))) return { text, verdict: "no" };
    return { text, verdict: found.every((some) => some.length > 0) ? "yes" : "not run" };
  });
}

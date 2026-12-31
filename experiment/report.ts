import { readdirSync, readFileSync } from "node:fs";
import { checkClaims, EVENTS, SETUPS, type Run } from "./claims.ts";

type Saved = Run & { why?: string };
const time = (seconds: number): string => (seconds < 60 ? `${seconds} s` : `${(seconds / 60).toFixed(1)} min`);

/** The lowest and the highest run of every setup and event, and the claims. */
export function report(all: readonly Saved[]): string {
  const runs = all.filter(({ why }) => !why);
  const cell = (values: number[], show: (value: number) => string): string => {
    if (values.length === 0) return "not run";
    const [low, high] = [show(Math.min(...values)), show(Math.max(...values))];
    return low === high ? low : `${low} to ${high}`;
  };
  const table = (pick: (run: Run) => number, show: (value: number) => string): string[] => [
    `| Event | ${SETUPS.map((setup) => `Setup ${setup}`).join(" | ")} |`,
    `|---|${"---|".repeat(SETUPS.length)}`,
    ...EVENTS.map((event) => `| ${event} | ${SETUPS.map((setup) => cell(runs.filter((run) => run.setup === setup && run.event === event).map(pick), show)).join(" | ")} |`),
  ];
  const thrownAway = all.filter(({ why }) => why);
  return [
    "## Time offline", "", ...table((run) => run.offlineSeconds, time), "",
    "## Lost orders", "", ...table((run) => run.lost, String), "",
    "## Claims", "", "| Claim | Holds |", "|---|---|", ...checkClaims(runs).map(({ text, verdict }) => `| ${text} | ${verdict} |`), "",
    `${runs.length} runs count, ${thrownAway.length} thrown away.`,
    ...thrownAway.map(({ setup, event, repeat, why }) => `- Setup ${setup}, ${event}, repeat ${repeat}: ${why}`), "",
  ].join("\n");
}

/** node experiment/report.ts <folder with results> */
if (import.meta.main) {
  const folder = process.argv[2] ?? "results";
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => /utd-[1-4]-\w+\.json$/.test(file));
  console.log(report(files.flatMap((file) => JSON.parse(readFileSync(`${folder}/${file}`, "utf8")) as Saved[])));
}

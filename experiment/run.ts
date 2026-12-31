import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { aws, terraform, terraformOutput, useState, waitFor } from "./aws.ts";
import { EVENTS, whyNot, type Event, type Run } from "./claims.ts";
import { HOW, mainDatabase, runScript, settle, type Place } from "./events.ts";
import { during, quiet } from "./measure.ts";
import { readName } from "./names.ts";

/**
 * Creates one setup on AWS and lets every event happen to it, one after the other.
 * It costs money until experiment/clean.ts has deleted everything again.
 *
 *   node experiment/run.ts --name utd-3-t7zq2k1 --image <image> --output results
 */
const CONTROL_SECONDS = 60;

const { values } = parseArgs({
  options: {
    name: { type: "string" },
    image: { type: "string" },
    output: { type: "string", default: "results" },
    events: { type: "string", default: EVENTS.join(" ") },
  },
});
const name = values.name && readName(values.name);
if (!name || !values.name || !values.image) throw new Error("--name and --image are needed. Make a name with experiment/new-name.ts");
const wanted = values.events.trim().split(/\s+/);
const unknown = wanted.filter((event) => !(EVENTS as readonly string[]).includes(event));
if (unknown.length > 0) throw new Error(`no such event: ${unknown.join(", ")}`);
// Always in the order of the plan: after the deleted table, the shop has another database.
const events: Event[] = EVENTS.filter((event) => wanted.includes(event));

await useState(values.name);
await terraform("apply", "-auto-approve", `-var=setup=${name.setup}`, `-var=run=${name.run}`, `-var=image=${values.image}`);
const { shop, tests } = await terraformOutput();
const place: Place = { aws, name: values.name, setup: name.setup, shop, darkZoneTests: ["use1-az1", "use1-az2"].map((zone) => tests[zone]!) };

await runScript(place, "setup");
if (events.includes("table-deleted")) {
  await waitFor("the first backup", 30, async () => {
    const found = name.setup === 4
      ? (await aws("rds", "describe-db-clusters", "--db-cluster-identifier", place.name)).DBClusters[0]
      : (await aws("rds", "describe-db-instances", "--db-instance-identifier", place.name)).DBInstances[0];
    return Boolean(found.LatestRestorableTime);
  }, 15);
}

mkdirSync(values.output, { recursive: true });
const runs: (Run & { why?: string })[] = [];
const repeat = Number(name.run.at(-1));

for (const event of events) {
  console.log(`\n== setup ${name.setup}: ${event}`);
  await settle(place);
  const mainBefore = await mainDatabase(place);
  const control = await quiet(shop, CONTROL_SECONDS);
  const base = { setup: name.setup, event, repeat };
  const controlRun: Run = { ...base, event: "nothing", ...control.counted };

  let measured = control;
  if (event !== "nothing") {
    const { happen, atLeast, atMost } = HOW[event];
    measured = await during(shop, () => happen(place), { atLeast: atLeast * 60, atMost: atMost * 60 });
  }
  const run: Run = { ...base, ...measured.counted };
  const why = whyNot(run, controlRun);
  const mainAfter = await mainDatabase(place);
  runs.push({ ...run, ...(why ? { why } : {}), ...{ control: control.counted, eventAt: measured.eventAt, mainBefore, mainAfter } });
  console.log(JSON.stringify(runs.at(-1), null, 2));

  // Written after every event, so that a later problem does not cost us the earlier ones.
  writeFileSync(`${values.output}/${place.name}.json`, `${JSON.stringify(runs, null, 2)}\n`);
  writeFileSync(`${values.output}/${place.name}-${event}-orders.json`, `${JSON.stringify(measured.orders)}\n`);
}

import { ask } from "../customers/order.ts";
import { waitFor, type Aws } from "./aws.ts";
import type { Event, Setup } from "./claims.ts";

/** One running copy of the experiment on AWS. */
export interface Place {
  aws: Aws;
  name: string;
  setup: Setup;
  shop: string;
  /** The prepared tests that cut the network, in the order of the zones. */
  darkZoneTests: readonly string[];
  /** Seconds between two looks at AWS. */
  pause?: number;
}

const TAG = "Key=Project,Value=unplug-the-datacenter";
const isAurora = (place: Place): boolean => place.setup === 4;

async function service({ aws, name }: Place) {
  const { services } = await aws("ecs", "describe-services", "--cluster", name, "--services", "shop");
  return services[0];
}
async function database({ aws, name, setup }: Place, id = name) {
  if (setup === 4) return (await aws("rds", "describe-db-clusters", "--db-cluster-identifier", id)).DBClusters[0];
  return (await aws("rds", "describe-db-instances", "--db-instance-identifier", id)).DBInstances[0];
}

/** Runs one script of the shop next to it, inside the private network. Returns what it printed. */
export async function runScript(place: Place, script: string): Promise<string> {
  const { aws, name, pause } = place;
  const { taskDefinition, networkConfiguration } = await service(place);
  const { tasks, failures } = await aws(
    "ecs", "run-task", "--cluster", name, "--launch-type", "FARGATE", "--task-definition", taskDefinition,
    "--network-configuration", JSON.stringify(networkConfiguration),
    "--overrides", JSON.stringify({ containerOverrides: [{ name: "shop", command: ["node", `shop/${script}.ts`] }] }),
  );
  if (!tasks?.[0]) throw new Error(`could not start ${script}: ${failures?.[0]?.reason}`);
  const task: string = tasks[0].taskArn;
  const ended = await waitFor(`${script} to end`, 10, async () => {
    const [now] = (await aws("ecs", "describe-tasks", "--cluster", name, "--tasks", task)).tasks;
    return now?.lastStatus === "STOPPED" && now;
  }, pause);
  if (ended.containers[0].exitCode !== 0) throw new Error(`${script} failed: ${ended.stoppedReason}`);
  return waitFor(`the output of ${script}`, 2, async () => {
    const { events } = await aws("logs", "get-log-events", "--log-group-name", `/utd/${name}`, "--log-stream-name", `shop/shop/${task.split("/").at(-1)}`).catch(() => ({ events: [] }));
    return events.map(({ message }: { message: string }) => message).join("\n");
  }, pause);
}

/** Waits until every copy of the shop and the database are as they should be. */
export async function settle(place: Place): Promise<void> {
  const { aws, pause } = place;
  await waitFor("the shop and its database to settle", 20, async () => {
    const shop = await service(place);
    if (shop.deployments.length !== 1 || shop.runningCount !== shop.desiredCount || shop.pendingCount !== 0) return false;
    const { TargetHealthDescriptions: targets } = await aws("elbv2", "describe-target-health", "--target-group-arn", shop.loadBalancers[0].targetGroupArn);
    if (targets.length !== shop.desiredCount || targets.some((one: any) => one.TargetHealth.State !== "healthy")) return false;
    const now = await database(place);
    return (now.Status ?? now.DBInstanceStatus) === "available";
  }, pause);
}

/** The address of the main database, from the database itself. AWS's own list can lag behind after a switch. */
export const mainDatabase = (place: Place): Promise<string> => ask<string>(`${place.shop}/database`);

/** The database subnets are 10.0.10.0/24 in the first zone and 10.0.11.0/24 in the second. */
export function zoneOf(address: string): 0 | 1 {
  const zone = /^10\.0\.1([01])\.\d+$/.exec(address)?.[1];
  if (!zone) throw new Error(`no database subnet has the address ${address}`);
  return zone === "0" ? 0 : 1;
}

async function appCrash({ aws, name, ...place }: Place): Promise<void> {
  const { taskArns } = await aws("ecs", "list-tasks", "--cluster", name, "--service-name", "shop", "--desired-status", "RUNNING");
  await aws("ecs", "stop-task", "--cluster", name, "--task", taskArns[0], "--reason", "the app crashes");
  await settle({ aws, name, ...place });
}

async function databaseRestart(place: Place): Promise<void> {
  const { aws, name, setup } = place;
  if (isAurora(place)) await aws("rds", "failover-db-cluster", "--db-cluster-identifier", name);
  else await aws("rds", "reboot-db-instance", "--db-instance-identifier", name, setup === 3 ? "--force-failover" : "--no-force-failover");
  await settle(place);
}

async function darkZone(place: Place): Promise<void> {
  const { aws, darkZoneTests, pause } = place;
  const test = darkZoneTests[zoneOf(await mainDatabase(place))]!;
  const { experiment } = await aws("fis", "start-experiment", "--experiment-template-id", test, "--tags", `Run=${place.name}`);
  await waitFor("the dark zone to end", 15, async () => {
    const { state } = (await aws("fis", "get-experiment", "--id", experiment.id)).experiment;
    if (["failed", "stopped", "cancelled"].includes(state.status)) throw new Error(`the network was not cut: ${state.reason}`);
    return state.status === "completed";
  }, pause);
  await settle(place);
}

/** Deletes the table, restores the backup next to the old database, and moves the shop to it. */
async function tableDeleted(place: Place): Promise<void> {
  const { aws, name, pause } = place;
  const moment = /deleted right after (\S+)/.exec(await runScript(place, "delete-table"))?.[1];
  if (!moment) throw new Error("nobody knows when the table was deleted");
  // AWS restores to a whole second, so we take the last one before the mistake.
  const until = `${moment.slice(0, 19)}Z`;

  const old = await waitFor("the backup to reach the mistake", 30, async () => {
    const now = await database(place);
    return Date.parse(now.LatestRestorableTime) >= Date.parse(until) && now;
  }, pause);
  const restored = `${name}-restored`;
  const same = [
    "--vpc-security-group-ids", ...old.VpcSecurityGroups.map((one: any) => one.VpcSecurityGroupId),
    "--db-subnet-group-name", name, "--tags", TAG, `Key=Run,Value=${name}`,
  ];
  if (isAurora(place)) {
    await aws("rds", "restore-db-cluster-to-point-in-time", "--source-db-cluster-identifier", name, "--db-cluster-identifier", restored, "--restore-to-time", until, ...same);
    await aws("rds", "create-db-instance", "--db-instance-identifier", `${restored}-0`, "--db-cluster-identifier", restored, "--engine", "aurora-postgresql", "--db-instance-class", "db.t4g.medium", "--no-publicly-accessible", "--tags", TAG, `Key=Run,Value=${name}`);
    await waitFor("the restored database", 60, async () => (await aws("rds", "describe-db-instances", "--db-instance-identifier", `${restored}-0`)).DBInstances[0].DBInstanceStatus === "available", pause);
  } else {
    await aws("rds", "restore-db-instance-to-point-in-time", "--source-db-instance-identifier", name, "--target-db-instance-identifier", restored, "--restore-time", until, "--db-instance-class", "db.t4g.micro", "--no-publicly-accessible", place.setup === 3 ? "--multi-az" : "--no-multi-az", ...same);
  }
  const found = await waitFor("the restored database", 60, async () => {
    const now = await database(place, restored);
    return (now.Status ?? now.DBInstanceStatus) === "available" && now;
  }, pause);
  await moveShop(place, isAurora(place) ? found.Endpoint : found.Endpoint.Address);
  await settle(place);
}

/** Starts the same shop again with another database. The password is part of the restored data, so it stays the same. */
async function moveShop(place: Place, host: string): Promise<void> {
  const { aws, name } = place;
  const { taskDefinition: old } = await aws("ecs", "describe-task-definition", "--task-definition", (await service(place)).taskDefinition);
  const { family, executionRoleArn, networkMode, containerDefinitions, requiresCompatibilities, cpu, memory, runtimePlatform } = old;
  containerDefinitions[0].environment.find((one: any) => one.name === "DB_HOST").value = host;
  const { taskDefinition } = await aws("ecs", "register-task-definition", "--cli-input-json", JSON.stringify({ family, executionRoleArn, networkMode, containerDefinitions, requiresCompatibilities, cpu, memory, runtimePlatform }));
  await aws("ecs", "update-service", "--cluster", name, "--service", "shop", "--task-definition", taskDefinition.taskDefinitionArn);
}

/** What we do, and for how many minutes the customers keep ordering at least and at most. */
export const HOW: Record<Exclude<Event, "nothing">, { happen: (place: Place) => Promise<void>; atLeast: number; atMost: number }> = {
  "app-crash": { happen: appCrash, atLeast: 3, atMost: 20 },
  "database-restart": { happen: databaseRestart, atLeast: 4, atMost: 20 },
  "dark-zone": { happen: darkZone, atLeast: 8, atMost: 25 },
  "table-deleted": { happen: tableDeleted, atLeast: 5, atMost: 75 },
};

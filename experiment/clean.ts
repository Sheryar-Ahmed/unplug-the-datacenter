import { parseArgs } from "node:util";
import { aws as realAws, isGone, stateBucket, stateKey, terraform, useState, waitFor, type Aws } from "./aws.ts";
import { isOld, OLD_HOURS, readName } from "./names.ts";

/** Everything that costs money by the hour, or that keeps such things alive. Returns the names of the runs. */
export async function whatExists(aws: Aws, bucket: string): Promise<{ states: Set<string>; all: Set<string> }> {
  const [states, databases, clusters, balancers, apps, networks] = await Promise.all([
    aws("s3api", "list-objects-v2", "--bucket", bucket, "--prefix", "runs/"),
    aws("rds", "describe-db-instances"),
    aws("rds", "describe-db-clusters"),
    aws("elbv2", "describe-load-balancers"),
    aws("ecs", "list-clusters"),
    aws("ec2", "describe-vpcs", "--filters", "Name=tag:Project,Values=unplug-the-datacenter"),
  ]);
  // utd-3-t7zq2k1-restored-0 belongs to utd-3-t7zq2k1.
  const owners = (names: (string | undefined)[]): Set<string> =>
    new Set(names.flatMap((name) => /utd-[1-4]-[0-9a-z]+/.exec(name ?? "")?.[0] ?? []));
  const list = (from: any, key: string, field: string): string[] => (from[key] ?? []).map((one: any) => one[field]);
  const withState = owners(list(states, "Contents", "Key"));
  return {
    states: withState,
    all: owners([
      ...withState,
      ...list(databases, "DBInstances", "DBInstanceIdentifier"),
      ...list(clusters, "DBClusters", "DBClusterIdentifier"),
      ...list(balancers, "LoadBalancers", "LoadBalancerName"),
      ...(apps.clusterArns ?? []),
      ...(networks.Vpcs ?? []).map((one: any) => one.Tags?.find((tag: any) => tag.Key === "Name")?.Value),
    ]),
  };
}

const unlessGone = async <T>(work: Promise<T>): Promise<T | undefined> =>
  work.catch((error) => {
    if (isGone(error)) return undefined;
    throw error;
  });

/** Deletes what the runner made without Terraform. It must go first, because it lives in Terraform's network. */
export async function deleteExtras(aws: Aws, name: string, pause = 15): Promise<void> {
  // A zone that is still dark gets its network back.
  const { experiments = [] } = await aws("fis", "list-experiments");
  for (const { id, tags, state } of experiments) {
    if (tags?.Run !== name || !["pending", "initiating", "running", "stopping"].includes(state.status)) continue;
    if (state.status !== "stopping") await aws("fis", "stop-experiment", "--id", id);
    await waitFor("the network to come back", 10, async () =>
      ["stopped", "completed", "failed"].includes((await aws("fis", "get-experiment", "--id", id)).experiment.state.status), pause);
  }

  const instance = ["--skip-final-snapshot", "--delete-automated-backups"];
  const extras: { list: string; key: string; field: string; status: string; option: string; id: string; remove: string; options: string[] }[] = [
    { list: "describe-db-instances", key: "DBInstances", field: "DBInstanceIdentifier", status: "DBInstanceStatus", option: "--db-instance-identifier", id: `${name}-restored`, remove: "delete-db-instance", options: instance },
    { list: "describe-db-instances", key: "DBInstances", field: "DBInstanceIdentifier", status: "DBInstanceStatus", option: "--db-instance-identifier", id: `${name}-restored-0`, remove: "delete-db-instance", options: ["--skip-final-snapshot"] },
    { list: "describe-db-clusters", key: "DBClusters", field: "DBClusterIdentifier", status: "Status", option: "--db-cluster-identifier", id: `${name}-restored`, remove: "delete-db-cluster", options: instance },
  ];
  for (const { list, key, field, status, option, id, remove, options } of extras) {
    await waitFor(`${id} to be deleted`, 30, async () => {
      const found = (await aws("rds", list))[key]?.find((one: any) => one[field] === id);
      if (!found) return true;
      // While it is still being made, AWS refuses to delete it. Then we try again.
      if (found[status] !== "deleting") await aws("rds", remove, option, id, ...options).catch((error) => {
        if (!isGone(error) && !/InvalidDB\w*State/.test(String(error.stderr ?? error))) throw error;
      });
      return false;
    }, pause);
  }
}

async function clean(name: string): Promise<void> {
  const parts = readName(name);
  if (!parts) throw new Error(`${name} is not a name of ours`);
  console.log(`\n== deleting ${name}`);
  await deleteExtras(realAws, name);
  // A run that was killed leaves its lock behind. Nobody else works on this run any more.
  const bucket = stateBucket();
  await unlessGone(realAws("s3api", "delete-object", "--bucket", bucket, "--key", `${stateKey(name)}.tflock`));
  await useState(name);
  await terraform("destroy", "-auto-approve", `-var=setup=${parts.setup}`, `-var=run=${parts.run}`, "-var=image=none");
  await realAws("s3api", "delete-object", "--bucket", bucket, "--key", stateKey(name));
}

/**
 * Deletes one run, or every run that is older than some hours. Fails if anything is
 * left, so that GitHub sends an email.
 *
 *   node experiment/clean.ts --name utd-3-t7zq2k1
 *   node experiment/clean.ts --older-than 3
 */
if (import.meta.main) {
  const { values } = parseArgs({ options: { name: { type: "string" }, "older-than": { type: "string", default: String(OLD_HOURS) } } });
  const hours = Number(values["older-than"]);
  if (!(hours >= 0)) throw new Error("--older-than must be a number of hours");
  if (values.name && !readName(values.name)) throw new Error(`${values.name} is not a name of ours`);
  // A name we cannot read is nobody's running test, so it counts as old.
  const due = (name: string): boolean => (values.name ? name === values.name : isOldOrUnknown(name, hours));
  function isOldOrUnknown(name: string, limit: number): boolean {
    const parts = readName(name);
    return !parts || isOld(parts, limit);
  }

  const before = await whatExists(realAws, stateBucket());
  console.log(`exists: ${[...before.all].join(", ") || "nothing"}`);
  let failed = false;
  for (const name of [...before.all].filter(due)) {
    // One run that cannot be deleted must not protect the others.
    await clean(name).catch((error) => {
      failed = true;
      console.error(error);
    });
  }
  const left = [...(await whatExists(realAws, stateBucket())).all].filter(due);
  if (left.length > 0) console.error(`STILL THERE AND COSTING MONEY: ${left.join(", ")}. Delete it by hand in the AWS console.`);
  else console.log("nothing old is left");
  if (failed || left.length > 0) process.exitCode = 1;
}

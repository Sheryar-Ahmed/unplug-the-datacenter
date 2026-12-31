import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { deleteExtras, whatExists } from "../experiment/clean.ts";
import type { Setup } from "../experiment/claims.ts";
import { HOW, zoneOf, type Place } from "../experiment/events.ts";
import { checkCommands, fakeAws, option } from "./fake-aws.ts";

/** CI must have the AWS tool. On your own computer the check is skipped if it is missing. */
const check = process.env["CI"] ? checkCommands : async (): Promise<void> => {};

let database = "10.0.11.7";
const shop = http.createServer((_, response) => response.end(JSON.stringify(database)));
before(() => new Promise<void>((resolve) => shop.listen(0, "127.0.0.1", resolve)));
after(() => shop.close());

const TASK = "arn:aws:ecs:us-east-1:123456789012:task/utd/0123456789abcdef";
/** Everything is healthy, and the second look at the backup finds it new enough. */
function healthyAws(setup: Setup) {
  let looks = 0;
  let host = "";
  const data = (id: string, cluster: boolean) => ({
    VpcSecurityGroups: [{ VpcSecurityGroupId: "sg-0123456789abcdef0" }],
    LatestRestorableTime: ++looks > 1 ? "2027-01-01T10:05:00.123000+00:00" : "2027-01-01T09:59:00+00:00",
    ...(cluster ? { Status: "available", Endpoint: `${id}.cluster.example` } : { DBInstanceStatus: "available", Endpoint: { Address: `${id}.example` } }),
  });
  const fake = fakeAws({
    "ecs describe-services": () => ({ services: [{ runningCount: 1, desiredCount: 1, pendingCount: 0, deployments: [{}], taskDefinition: "utd:1", loadBalancers: [{ targetGroupArn: "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/utd/0123" }], networkConfiguration: { awsvpcConfiguration: { subnets: ["subnet-0123"], securityGroups: ["sg-0123"], assignPublicIp: "ENABLED" } } }] }),
    "ecs list-tasks": () => ({ taskArns: [TASK] }),
    "ecs stop-task": () => ({}),
    "ecs run-task": () => ({ tasks: [{ taskArn: TASK }], failures: [] }),
    "ecs describe-tasks": () => ({ tasks: [{ lastStatus: "STOPPED", containers: [{ exitCode: 0 }] }] }),
    "ecs describe-task-definition": () => ({ taskDefinition: { taskDefinitionArn: "old", revision: 1, status: "ACTIVE", family: "utd", executionRoleArn: "arn:aws:iam::123456789012:role/utd-start-app", networkMode: "awsvpc", cpu: "256", memory: "512", requiresCompatibilities: ["FARGATE"], runtimePlatform: { cpuArchitecture: "ARM64", operatingSystemFamily: "LINUX" }, containerDefinitions: [{ name: "shop", image: "shop", environment: [{ name: "DB_HOST", value: "old.example" }, { name: "DB_NAME", value: "shop" }], secrets: [{ name: "DB_PASSWORD", valueFrom: "arn" }] }] } }),
    "ecs register-task-definition": (options) => {
      host = JSON.parse(option(options, "--cli-input-json")!).containerDefinitions[0].environment[0].value;
      return { taskDefinition: { taskDefinitionArn: "utd:2" } };
    },
    "ecs update-service": () => ({}),
    "logs get-log-events": () => ({ events: [{ message: "deleted right after 2027-01-01T10:00:07.891Z" }] }),
    "elbv2 describe-target-health": () => ({ TargetHealthDescriptions: [{ TargetHealth: { State: "healthy" } }] }),
    "rds describe-db-instances": (options) => ({ DBInstances: [data(option(options, "--db-instance-identifier")!, false)] }),
    "rds describe-db-clusters": (options) => ({ DBClusters: [data(option(options, "--db-cluster-identifier")!, true)] }),
    "rds reboot-db-instance": () => ({}),
    "rds failover-db-cluster": () => ({}),
    "rds restore-db-instance-to-point-in-time": () => ({}),
    "rds restore-db-cluster-to-point-in-time": () => ({}),
    "rds create-db-instance": () => ({}),
    "fis start-experiment": () => ({ experiment: { id: "EXP1" } }),
    "fis get-experiment": () => ({ experiment: { state: { status: "completed" } } }),
  });
  const place: Place = { aws: fake.aws, name: `utd-${setup}-t7zq2k1`, setup, shop: `http://127.0.0.1:${(shop.address() as AddressInfo).port}`, darkZoneTests: ["TEST-A", "TEST-B"], pause: 0.01 };
  return { ...fake, place, host: () => host };
}

test("the app crashes: one copy is stopped", async () => {
  const { place, did, asked } = healthyAws(2);
  await HOW["app-crash"].happen(place);
  assert.equal(did("stop-task").length, 1);
  await check(asked);
});

test("the database restarts, and the standby or the reader takes over where there is one", async () => {
  for (const [setup, expected] of [[1, "--no-force-failover"], [2, "--no-force-failover"], [3, "--force-failover"]] as const) {
    const { place, did, asked } = healthyAws(setup);
    await HOW["database-restart"].happen(place);
    assert.ok(did("reboot-db-instance")[0]?.includes(expected));
    if (setup !== 2) await check(asked);
  }
  const { place, did, asked } = healthyAws(4);
  await HOW["database-restart"].happen(place);
  assert.equal(did("failover-db-cluster").length, 1);
  await check(asked);
});

test("the zone with the main database goes dark, wherever it is", async () => {
  for (const [address, expected] of [["10.0.10.5", "TEST-A"], ["10.0.11.5", "TEST-B"]] as const) {
    database = address;
    const { place, did, asked } = healthyAws(3);
    await HOW["dark-zone"].happen(place);
    assert.equal(option(did("start-experiment")[0]!, "--experiment-template-id"), expected);
    await check(asked);
  }
  assert.throws(() => zoneOf("10.0.1.5"), /no database subnet/);
});

test("a network that was not cut is an error, not a good result", async () => {
  const { place } = healthyAws(3);
  const aws = place.aws;
  place.aws = async (...command) => (command[1] === "get-experiment" ? { experiment: { state: { status: "failed", reason: "no rights" } } } : aws(...command));
  await assert.rejects(HOW["dark-zone"].happen(place), /not cut: no rights/);
});

test("the table is deleted: the backup of the second before is restored, and the shop moves there", async () => {
  for (const setup of [1, 3, 4] as const) {
    const { place, did, asked, host } = healthyAws(setup);
    await HOW["table-deleted"].happen(place);
    const restore = did(setup === 4 ? "restore-db-cluster-to-point-in-time" : "restore-db-instance-to-point-in-time")[0]!;
    assert.equal(option(restore, setup === 4 ? "--restore-to-time" : "--restore-time"), "2027-01-01T10:00:07Z");
    if (setup !== 4) assert.ok(restore.includes(setup === 3 ? "--multi-az" : "--no-multi-az"));
    assert.equal(host(), `${place.name}-restored${setup === 4 ? ".cluster" : ""}.example`);
    assert.equal(option(did("update-service")[0]!, "--task-definition"), "utd:2");
    await check(asked);
  }
});

test("the cleanup finds every run, also without its Terraform state", async () => {
  const { aws, asked } = fakeAws({
    "s3api list-objects-v2": () => ({ Contents: [{ Key: "runs/utd-1-t7zq2k1.tfstate" }] }),
    "rds describe-db-instances": () => ({ DBInstances: [{ DBInstanceIdentifier: "utd-3-t7zq2k2-restored" }, { DBInstanceIdentifier: "somebody-else" }] }),
    "rds describe-db-clusters": () => ({ DBClusters: [{ DBClusterIdentifier: "utd-4-t7zq2k3" }] }),
    "elbv2 describe-load-balancers": () => ({ LoadBalancers: [] }),
    "ecs list-clusters": () => ({ clusterArns: ["arn:aws:ecs:us-east-1:123456789012:cluster/utd-2-t7zq2k4"] }),
    "ec2 describe-vpcs": () => ({ Vpcs: [{ Tags: [{ Key: "Name", Value: "utd-1-t7zq2k5" }] }] }),
  });
  const { all, states } = await whatExists(aws, "bucket");
  assert.deepEqual([...all].sort(), ["utd-1-t7zq2k1", "utd-1-t7zq2k5", "utd-2-t7zq2k4", "utd-3-t7zq2k2", "utd-4-t7zq2k3"]);
  assert.deepEqual([...states], ["utd-1-t7zq2k1"]);
  await check(asked);
});

test("the cleanup gives the network back and tries again while a database is still being made", async () => {
  const name = "utd-3-t7zq2k1";
  let tries = 0;
  let status: string | undefined = "creating";
  let dark = "running";
  const { aws, asked, did } = fakeAws({
    "fis list-experiments": () => ({ experiments: [{ id: "EXP1", tags: { Run: name }, state: { status: dark } }, { id: "EXP2", tags: { Run: "utd-1-t7zq2k1" }, state: { status: "running" } }] }),
    "fis stop-experiment": () => void (dark = "stopped"),
    "fis get-experiment": () => ({ experiment: { state: { status: dark } } }),
    "rds describe-db-instances": () => {
      if (status === "deleting") status = undefined;
      return { DBInstances: status ? [{ DBInstanceIdentifier: `${name}-restored`, DBInstanceStatus: status }, { DBInstanceIdentifier: name, DBInstanceStatus: "available" }] : [] };
    },
    "rds describe-db-clusters": () => ({ DBClusters: [{ DBClusterIdentifier: `${name}-restored`, Status: "available" }].filter(() => did("delete-db-cluster").length === 0) }),
    "rds delete-db-instance": () => {
      if (++tries < 3) throw Object.assign(new Error("no"), { stderr: "An error occurred (InvalidDBInstanceState)" });
      status = "deleting";
    },
    "rds delete-db-cluster": () => ({}),
  });
  await deleteExtras(aws, name, 0.01);
  assert.equal(did("stop-experiment").length, 1, "another run's experiment is left alone");
  assert.equal(tries, 3);
  assert.ok(did("delete-db-instance").every((command) => option(command, "--db-instance-identifier") === `${name}-restored`));
  assert.equal(did("delete-db-cluster").length, 1);
  await check(asked);
});

test("the AWS tool really refuses a wrong command", { skip: !process.env["CI"] }, async () => {
  await assert.rejects(checkCommands([["rds", "reboot-db-instance", "--force-failover"]]), /db-instance-identifier/);
  await assert.rejects(checkCommands([["ecs", "register-task-definition", "--cli-input-json", '{"family":"x","containerDefinitions":[{"nmae":"typo"}]}']]), /nmae/);
});

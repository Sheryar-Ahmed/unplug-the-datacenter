import { execFile, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

/** Runs one command of the AWS command line tool and returns its answer. */
export type Aws = (...command: string[]) => Promise<any>;

const run = promisify(execFile);

export const aws: Aws = async (...command) => {
  const { stdout } = await run("aws", [...command, "--region", "us-east-1", "--output", "json", "--no-cli-pager"], { maxBuffer: 50_000_000 });
  // Some commands say nothing if there is nothing to say.
  return stdout.trim() ? JSON.parse(stdout) : {};
};

/** True if AWS says that the thing does not exist. Any other problem is still a problem. */
export const isGone = (error: unknown): boolean => /NotFound|NoSuch|does not exist/.test(String((error as { stderr?: string })?.stderr ?? error));

/** Asks again and again until there is an answer. */
export async function waitFor<T>(what: string, minutes: number, look: () => Promise<T | undefined | false>, seconds = 5): Promise<T> {
  const end = Date.now() + minutes * 60_000;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() >= end) throw new Error(`waited ${minutes} minutes for this: ${what}`);
    await sleep(seconds * 1000);
  }
}

/** Runs Terraform in infra/shop and shows what it says. */
export const terraform = (...command: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    spawn("terraform", ["-chdir=infra/shop", ...command], { stdio: "inherit", env: { ...process.env, TF_INPUT: "0", TF_IN_AUTOMATION: "1" } })
      .on("error", reject)
      .on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`terraform ${command[0]} failed`))));
  });

export async function terraformOutput(): Promise<{ shop: string; tests: Record<string, string> }> {
  const { stdout } = await run("terraform", ["-chdir=infra/shop", "output", "-json"]);
  const output = JSON.parse(stdout);
  return { shop: output.shop.value, tests: output.dark_zone_tests.value };
}

/** Every run has its own Terraform state in the bucket. */
export const stateKey = (name: string): string => `runs/${name}.tfstate`;
export function stateBucket(): string {
  const bucket = process.env["AWS_STATE_BUCKET"];
  if (!bucket) throw new Error("AWS_STATE_BUCKET is missing");
  return bucket;
}
export const useState = (name: string): Promise<void> =>
  terraform("init", "-reconfigure", "-lockfile=readonly", `-backend-config=bucket=${stateBucket()}`, `-backend-config=key=${stateKey(name)}`, "-backend-config=region=us-east-1", "-backend-config=use_lockfile=true");

import { SETUPS, type Setup } from "./claims.ts";

/** Longer than any run may take. Older things are forgotten things. */
export const OLD_HOURS = 3;

export interface Name {
  setup: Setup;
  /** The part that Terraform knows as "run". */
  run: string;
  started: Date;
}

/** Like utd-3-t7zq2k1: setup 3, the second it was started, repeat 1. */
export const newName = (setup: Setup, repeat: number, now = new Date()): string =>
  `utd-${setup}-${Math.floor(now.getTime() / 1000).toString(36)}${repeat}`;

/** Undefined if the name is not one of ours. */
export function readName(name: string): Name | undefined {
  const [, setup, run, seconds] = /^utd-([1-4])-(([0-9a-z]{6})[1-9])$/.exec(name) ?? [];
  if (!setup || !run || !seconds) return undefined;
  return { setup: SETUPS[Number(setup) - 1]!, run, started: new Date(parseInt(seconds, 36) * 1000) };
}

export const isOld = (name: Name, hours: number, now = new Date()): boolean =>
  now.getTime() - name.started.getTime() >= hours * 3_600_000;

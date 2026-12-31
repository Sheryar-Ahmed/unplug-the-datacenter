import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Aws } from "../experiment/aws.ts";

type Answer = (options: string[]) => unknown;

/** A pretend AWS with written answers. It remembers every command. */
export function fakeAws(answers: Record<string, Answer>): { aws: Aws; asked: string[][]; did: (action: string) => string[][] } {
  const asked: string[][] = [];
  const aws: Aws = async (...command) => {
    asked.push(command);
    const answer = answers[command.slice(0, 2).join(" ")];
    if (!answer) throw new Error(`no answer for: aws ${command.join(" ")}`);
    return structuredClone(await answer(command.slice(2)));
  };
  return { aws, asked, did: (action) => asked.filter((command) => command[1] === action) };
}

export const option = (command: string[], name: string): string | undefined => command[command.indexOf(name) + 1];

/**
 * Lets the real AWS tool check commands without sending them: with
 * --generate-cli-skeleton it only looks for wrong names, types and missing options.
 */
export async function checkCommands(commands: string[][]): Promise<void> {
  const different = [...new Map(commands.map((command) => [command.map((word) => (word.startsWith("-") ? word : "")).join(" ") + command[1], command])).values()];
  const wait = [...different];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let command = wait.pop(); command; command = wait.pop()) {
        await promisify(execFile)("aws", [...command, "--region", "us-east-1", "--generate-cli-skeleton", "output"]);
      }
    }),
  );
}

import { execFile } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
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
 * Lets the real AWS tool check commands without AWS: it sends them to a small
 * server right here, with made-up keys. The tool only sends a command if every
 * name, type and needed option is right. The server refuses all of them.
 */
export async function checkCommands(commands: string[][]): Promise<void> {
  const received: string[] = [];
  const server = http.createServer((request, response) => {
    received.push(request.url!);
    request.resume().on("end", () => response.writeHead(400).end());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env = { PATH: process.env["PATH"], AWS_ACCESS_KEY_ID: "made-up", AWS_SECRET_ACCESS_KEY: "made-up", AWS_MAX_ATTEMPTS: "1", AWS_EC2_METADATA_DISABLED: "true" };

  const wait = [...new Map(commands.map((command) => [command.map((word, i) => (i < 2 || word.startsWith("--") ? word : "")).join(" "), command])).values()];
  const different = wait.length;
  try {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let command = wait.pop(); command; command = wait.pop()) {
          const { code, stderr } = await promisify(execFile)("aws", [...command, "--region", "us-east-1", "--endpoint-url", endpoint], { env }).then(
            () => ({ code: 0, stderr: "" }),
            (error: { code: number; stderr: string }) => error,
          );
          // 252: the command itself is wrong. Any other code is only about the server's answer.
          if (code === 252) throw new Error(`aws ${command.join(" ")}\n${stderr}`);
        }
      }),
    );
    if (received.length !== different) throw new Error(`${different} commands, but ${received.length} were sent`);
  } finally {
    server.close();
  }
}

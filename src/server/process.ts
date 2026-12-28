import { type ChildProcess, spawn } from "node:child_process";
import { StudioError } from "./errors.ts";

export type CommandResult = { code: number | null; stdout: string; stderr: string };
export type RunOptions = {
  cwd: string;
  input?: string | Uint8Array;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
  signal?: AbortSignal | undefined;
};

/** Runs a program without a shell. Rejects only when it could not run to its end. */
export function runProgram(label: string, file: string, args: string[], { cwd, input = "", env = process.env, timeout = 30_000, signal }: RunOptions): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new StudioError(499, "aborted", "그만두었습니다."));
    // Its own process group lets a stop reach the programs it started.
    const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: "pipe", detached: process.platform !== "win32" });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const stop = () => killTree(child);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeout);
    signal?.addEventListener("abort", stop, { once: true });
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    };
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdin.on("error", () => { /* The program may exit without reading its input. */ });
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish();
      reject(error.code === "ENOENT"
        ? new StudioError(500, "not-installed", `${label} 프로그램을 찾을 수 없습니다.`)
        : new StudioError(500, "command", `${label} 명령을 실행하지 못했습니다: ${error.message}`));
    });
    child.on("close", (code) => {
      finish();
      if (signal?.aborted) return reject(new StudioError(499, "aborted", "그만두었습니다."));
      if (timedOut) return reject(new StudioError(504, "timeout", `${label} 명령이 ${timeout / 1000}초 안에 끝나지 않았습니다.`));
      resolve({ code, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") });
    });
    child.stdin.end(input);
  });
}

function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill();
  }
}

export function lastLines(text: string, count = 6, length = 600): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, "").trim().split("\n").slice(-count).join("\n").slice(-length);
}

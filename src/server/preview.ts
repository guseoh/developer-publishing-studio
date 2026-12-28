import { type ChildProcess, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { PreviewStatus } from "../shared/types.ts";
import type { Project } from "./project.ts";

type DevServer = { pid: number; url: string; startedAt: number };

/**
 * Finds or starts the blog's own Astro dev server. Astro allows one per project
 * and records it in .astro/dev.json, which can outlive the process.
 */
export class Preview {
  readonly #project: Project;
  readonly #onChange: (status: PreviewStatus) => void;
  readonly #timeout: number;
  #child: ChildProcess | undefined;
  #ownedPid: number | undefined;
  #starting: Promise<void> | undefined;
  #closed = false;
  #log: string[] = [];
  status: PreviewStatus = { state: "stopped" };

  constructor(project: Project, onChange: (status: PreviewStatus) => void, timeout = 60_000) {
    this.#project = project;
    this.#onChange = onChange;
    this.#timeout = timeout;
  }

  ensure(): Promise<void> {
    this.#starting ??= this.#ensure().finally(() => {
      this.#starting = undefined;
    });
    return this.#starting;
  }

  /**
   * Waits until the dev server can show a page. Astro notices a new post after a
   * moment, and an error page shown before that would stay on screen. The first
   * page after a fresh install takes several seconds, without any answer.
   */
  async ready(page: string, { silent = 30_000, failing = 5_000 } = {}): Promise<boolean> {
    const end = Date.now() + silent;
    let failingUntil = Infinity;
    while (this.status.state === "running" && !this.#closed) {
      const left = end - Date.now();
      if (left <= 0 || Date.now() > failingUntil) break;
      const ok = await fetch(`${this.status.url}${page}`, { signal: AbortSignal.timeout(left) }).then(async (response) => {
        await response.body?.cancel();
        return response.ok;
      }, () => null);
      if (ok) return true;
      if (ok === false) failingUntil = Math.min(failingUntil, Date.now() + failing);
      await sleep(150);
    }
    return false;
  }

  /** Stops only a server that Studio started. */
  close(): void {
    this.#closed = true;
    if (this.#ownedPid === undefined) return;
    try {
      process.kill(this.#ownedPid);
    } catch {
      // Already gone.
    }
  }

  async #ensure(): Promise<void> {
    const existing = await this.#find();
    if (existing) {
      return this.#set({ state: "running", url: existing.url, owned: existing.pid === this.#ownedPid });
    }

    this.#set({ state: "starting" });
    const startedAt = Date.now();
    let exited = false;
    try {
      this.#child = await this.#spawn();
    } catch (error) {
      return this.#set({ state: "failed", message: `개발 서버를 시작하지 못했습니다. ${(error as Error).message}` });
    }
    const child = this.#child;
    this.#ownedPid = child.pid;
    child.once("exit", (code) => {
      exited = true;
      if (this.#ownedPid === child.pid) this.#ownedPid = undefined;
      if (this.status.state === "running" && this.status.owned && !this.#closed) {
        this.#fail(`개발 서버가 종료됐습니다(코드 ${code ?? "없음"}).`);
      }
    });

    while (Date.now() - startedAt < this.#timeout && !this.#closed) {
      const server = await this.#find();
      if (server) {
        // Astro can hand over to a background process of its own.
        const owned = server.pid === child.pid || server.startedAt >= startedAt;
        if (owned) this.#ownedPid = server.pid;
        return this.#set({ state: "running", url: server.url, owned });
      }
      if (exited) return this.#fail("개발 서버가 바로 종료됐습니다.");
      await sleep(150);
    }
    if (this.#closed) return;
    child.kill();
    this.#set({ state: "failed", message: `개발 서버가 ${this.#timeout / 1000}초 안에 준비되지 않았습니다.\n${this.#tail()}` });
  }

  async #spawn(): Promise<ChildProcess> {
    const packageDir = path.join(this.#project.root, "node_modules", "astro");
    const manifest = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8").catch(() => {
      throw new Error("블로그 폴더에서 npm ci를 먼저 실행해 주세요.");
    })) as { bin?: string | Record<string, string> };
    const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.astro;
    if (!bin) throw new Error("설치된 Astro의 실행 파일을 찾을 수 없습니다.");
    // With these set, Astro assumes a coding agent and detaches from Studio.
    const { AI_AGENT: _agent, CLAUDECODE: _claude, ...env } = process.env;
    const child = spawn(process.execPath, [path.join(packageDir, bin), "dev", "--host", "127.0.0.1"], {
      cwd: this.#project.root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
    });
    this.#log = [];
    const collect = (chunk: Buffer) => {
      this.#log = [...this.#log, ...chunk.toString("utf8").split("\n")].slice(-40);
      if (process.env.STUDIO_DEBUG) process.stderr.write(chunk);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (error) => collect(Buffer.from(error.message)));
    return child;
  }

  async #find(): Promise<DevServer | null> {
    const server = await readFile(path.join(this.#project.root, ".astro", "dev.json"), "utf8").then(parseDevFile, () => null);
    if (!server || !isAlive(server.pid)) return null;
    // A reused process id is not enough: the server has to answer.
    const answers = await fetch(server.url, { signal: AbortSignal.timeout(3_000), redirect: "manual" }).then(async (response) => {
      await response.body?.cancel();
      return true;
    }, () => false);
    return answers ? server : null;
  }

  #tail(): string {
    return this.#output().split("\n").slice(-8).join("\n");
  }

  #output(): string {
    // eslint-disable-next-line no-control-regex
    return this.#log.join("\n").replace(/\u001b\[[0-9;]*m/g, "").trim();
  }

  #fail(message: string): void {
    const cause = findCause(this.#output(), this.#project.contentDir);
    this.#set({ state: "failed", message: `${message}\n${this.#tail()}`, ...(cause ? { cause } : {}) });
  }

  #set(status: PreviewStatus): void {
    this.status = status;
    if (!this.#closed) this.#onChange(status);
  }
}

/** Reads which post Astro refused. One post with wrong front matter, even a draft, keeps it from starting. */
export function findCause(output: string, contentDir: string): PreviewStatus["cause"] | null {
  const [, details = "", file] = output.match(/InvalidContentEntryDataError\][^\n]*\n([\s\S]*?)\n\s*Hint:[\s\S]*?Location:\s*(\S.*?\.md):\d+/) ?? [];
  if (!file) return null;
  const post = path.relative(contentDir, path.resolve(file)).split(path.sep).join("/");
  if (post.startsWith("../")) return null;
  return { post, fields: [...details.matchAll(/^\s+\**([\w.]+)\**:/gm)].map((match) => match[1]!) };
}

/** Accepts only a loopback URL, because it is shown in a frame inside Studio. */
export function parseDevFile(text: string): DevServer | null {
  try {
    const value = JSON.parse(text) as { pid?: unknown; url?: unknown; startedAt?: unknown };
    const url = new URL(String(value.url));
    if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    if (typeof value.pid !== "number" || !Number.isInteger(value.pid) || value.pid <= 0) return null;
    return { pid: value.pid, url: url.origin, startedAt: Date.parse(String(value.startedAt)) || 0 };
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

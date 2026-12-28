import { readFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import type { StudioState } from "../shared/types.ts";
import { writeAtomic } from "./files.ts";

type Instance = { pid: number; url: string };

/** Lets a second double-click on the shortcut open the Studio that is already running. */
export class InstanceFile {
  readonly #file: string;

  constructor(dataDir: string) {
    this.#file = path.join(dataDir, "instance.json");
  }

  /** The running Studio's address, unless it shows another blog than `folder`. */
  async running(folder?: string): Promise<string | null> {
    try {
      const { url } = JSON.parse(await readFile(this.#file, "utf8")) as Instance;
      const { origin, port, hostname, searchParams } = new URL(url);
      if (hostname !== "127.0.0.1") return null;
      const response = await fetch(`${origin}/api/state`, {
        headers: { cookie: `studio_${port}=${searchParams.get("token")}` },
        signal: AbortSignal.timeout(2000)
      });
      if (!response.ok) return null;
      const { project } = await response.json() as StudioState;
      return folder === undefined || project?.root === await realpath(folder) ? url : null;
    } catch {
      return null; // No file, or a Studio that ended without removing it.
    }
  }

  /** The address holds the access token, so only this user may read the file. */
  async write(url: string): Promise<void> {
    await writeAtomic(this.#file, JSON.stringify({ pid: process.pid, url } satisfies Instance), 0o600);
  }

  async remove(): Promise<void> {
    const { pid } = await readFile(this.#file, "utf8").then((text) => JSON.parse(text) as Instance, () => ({ pid: 0 }));
    if (pid === process.pid) await rm(this.#file, { force: true });
  }
}

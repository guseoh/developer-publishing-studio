import { createHash } from "node:crypto";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Snapshot } from "../shared/types.ts";
import { StudioError } from "./errors.ts";
import { writeAtomic } from "./files.ts";
import { decode, hashBytes, toEditorText } from "./text.ts";

const KEEP = 50;
/** Autosave runs every second, so a snapshot per save would only cover the last minute. */
const INTERVAL = 2 * 60_000;
const NAME = /^(\d{13})-(\d{4})-([0-9a-f]{12})\.md$/;

export class SnapshotStore {
  readonly #root: string;
  readonly #now: () => number;
  #sequence = 0;

  constructor(dataDir: string, projectRoot: string, now: () => number = Date.now) {
    this.#root = path.join(dataDir, "snapshots", createHash("sha256").update(projectRoot).digest("hex").slice(0, 16));
    this.#now = now;
  }

  async add(post: string, bytes: Uint8Array, force = false): Promise<void> {
    const directory = this.#directory(post);
    const names = await this.#names(post);
    const latest = names[0]?.match(NAME);
    const now = this.#now();
    const hash = hashBytes(bytes).slice(0, 12);
    if (latest?.[3] === hash) return;
    if (!force && latest && now - Number(latest[1]) < INTERVAL) return;
    // The sequence keeps the order of snapshots taken within one millisecond.
    this.#sequence = (this.#sequence + 1) % 10_000;
    await writeAtomic(path.join(directory, `${now}-${String(this.#sequence).padStart(4, "0")}-${hash}.md`), bytes);
    await Promise.all(names.slice(KEEP - 1).map((name) => rm(path.join(directory, name), { force: true })));
  }

  async list(post: string): Promise<Snapshot[]> {
    const directory = this.#directory(post);
    return Promise.all((await this.#names(post)).map(async (name) => ({
      id: name,
      savedAt: new Date(Number(name.slice(0, 13))).toISOString(),
      size: (await stat(path.join(directory, name))).size
    })));
  }

  async read(post: string, id: string): Promise<string> {
    if (!NAME.test(id)) throw new StudioError(400, "bad-snapshot", "기록을 찾을 수 없습니다.");
    const bytes = await readFile(path.join(this.#directory(post), id)).catch(() => {
      throw new StudioError(404, "bad-snapshot", "기록을 찾을 수 없습니다.");
    });
    return toEditorText(decode(bytes));
  }

  async #names(post: string): Promise<string[]> {
    const names = await readdir(this.#directory(post)).catch(() => [] as string[]);
    return names.filter((name) => NAME.test(name)).sort().reverse();
  }

  // Hashed so that any post path is a safe folder name on every platform.
  #directory(post: string): string {
    return path.join(this.#root, createHash("sha256").update(post).digest("hex").slice(0, 24));
  }
}

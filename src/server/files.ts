import { randomBytes } from "node:crypto";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** Studio's own data lives outside the blog so it never shows up in Git. */
export function dataDirectory(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
  if (env.STUDIO_DATA_DIR) return path.resolve(env.STUDIO_DATA_DIR);
  if (platform === "win32") return path.join(env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local"), "DeveloperPublishingStudio");
  if (platform === "darwin") return path.join(homedir(), "Library", "Application Support", "DeveloperPublishingStudio");
  return path.join(env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"), "developer-publishing-studio");
}

/** Creates a file that must not exist yet. A failed write leaves nothing behind. */
export async function writeNew(target: string, content: Uint8Array): Promise<void> {
  const handle = await open(target, "wx");
  try {
    await handle.writeFile(content);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(target, { force: true });
    throw error;
  }
  await handle.close();
}

export const removeFile = (target: string): Promise<void> => withRetry(() => rm(target));

/** Replaces a file in one step: readers see the old or the new content, never a partial one. */
export async function writeAtomic(target: string, content: string | Uint8Array, newMode = 0o644): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomBytes(4).toString("hex")}.studio-tmp`);
  const mode = await stat(target).then((entry) => entry.mode & 0o777, () => newMode);
  try {
    const handle = await open(temporary, "wx", mode);
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await withRetry(() => rename(temporary, target));
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

// On Windows a scanner or the dev server can hold the file for a moment.
async function withRetry(task: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (attempt >= 5 || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw error;
      await sleep(40 * (attempt + 1));
    }
  }
}

import { readFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./files.ts";

type Settings = {
  lastProject?: string;
  /** Project root → fingerprint of the commands the person allowed. */
  trusted: Record<string, string>;
};

export class SettingsStore {
  readonly #file: string;

  constructor(dataDir: string) {
    this.#file = path.join(dataDir, "settings.json");
  }

  async read(): Promise<Settings> {
    try {
      const value = JSON.parse(await readFile(this.#file, "utf8")) as Partial<Settings>;
      return { ...value, trusted: { ...value.trusted } };
    } catch {
      return { trusted: {} };
    }
  }

  async update(change: (settings: Settings) => void): Promise<void> {
    const settings = await this.read();
    change(settings);
    await writeAtomic(this.#file, `${JSON.stringify(settings, null, 2)}\n`);
  }
}

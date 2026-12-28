import type { PostDocument } from "../shared/types.ts";

export type SaveState =
  | { kind: "saved" }
  | { kind: "dirty" }
  | { kind: "saving" }
  /** `disk: null` means the file was deleted. */
  | { kind: "conflict"; disk: PostDocument | null }
  | { kind: "error"; message: string };

export type SessionApi = {
  read: (path: string) => Promise<PostDocument>;
  save: (path: string, source: string, baseHash: string | null) => Promise<PostDocument>;
  /** Keeps text that is about to be discarded in the post's history. */
  keep: (path: string, source: string) => Promise<unknown>;
};

export class ConflictError extends Error {
  readonly disk: PostDocument | null;
  constructor(disk: PostDocument | null) {
    super("conflict");
    this.disk = disk;
  }
}

type Hooks = {
  onState: (state: SaveState) => void;
  /** The editor must show this text instead of its own. */
  onReplace: (source: string) => void;
  isComposing?: () => boolean;
};

type Timing = { idle: number; composing: number; retry: number; missing: number };
const TIMING: Timing = { idle: 1000, composing: 300, retry: 3000, missing: 400 };

/** Autosave and conflict handling for one open post, independent of the UI. */
export class DocumentSession {
  readonly path: string;
  readonly #api: SessionApi;
  readonly #hooks: Hooks;
  readonly #timing: Timing;
  #text: string;
  #saved: string;
  #base: string | null;
  #state: SaveState = { kind: "saved" };
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saving: Promise<boolean> | undefined;
  #recheck = false;
  #disposed = false;

  constructor(document: PostDocument, api: SessionApi, hooks: Hooks, timing: Partial<Timing> = {}) {
    this.path = document.path;
    this.#text = this.#saved = document.source;
    this.#base = document.hash;
    this.#api = api;
    this.#hooks = hooks;
    this.#timing = { ...TIMING, ...timing };
  }

  get state(): SaveState {
    return this.#state;
  }

  get text(): string {
    return this.#text;
  }

  get hasUnsavedText(): boolean {
    return this.#text !== this.#saved;
  }

  edit(text: string): void {
    this.#text = text;
    // While a conflict is open, saving waits for the person's choice.
    if (this.#state.kind === "conflict") return;
    if (!this.#saving) this.#set(this.hasUnsavedText ? { kind: "dirty" } : { kind: "saved" });
    if (this.hasUnsavedText) this.#schedule(this.#timing.idle);
    else clearTimeout(this.#timer);
  }

  /** Saves now. Resolves to true when everything typed so far is on disk. */
  flush(): Promise<boolean> {
    clearTimeout(this.#timer);
    if (this.#state.kind === "conflict") return Promise.resolve(false);
    if (!this.hasUnsavedText && !this.#saving) return Promise.resolve(true);
    this.#saving ??= this.#save().finally(() => {
      this.#saving = undefined;
      if (this.#recheck) {
        this.#recheck = false;
        void this.refresh();
      }
    });
    return this.#saving;
  }

  /** Called when the file changed on disk, including through our own saves. */
  external(hash: string | null): void {
    if (this.#saving) {
      // This may be the save in progress. Compare again once its hash is known.
      this.#recheck = true;
    } else if (hash !== this.#base) {
      void this.refresh();
    }
  }

  /** Compares the editor with the disk and loads or reports what changed. */
  async refresh(): Promise<void> {
    if (this.#saving) {
      this.#recheck = true;
      return;
    }
    const base = this.#base;
    let disk: PostDocument | null;
    try {
      disk = await this.#readOrNull();
      if (disk === null) {
        // Git and some editors replace a file by deleting and recreating it.
        await new Promise((resolve) => setTimeout(resolve, this.#timing.missing));
        disk = await this.#readOrNull();
      }
    } catch {
      return; // The server is unreachable; the next save reports it.
    }
    if (this.#disposed || this.#saving || this.#base !== base) return;
    if (disk?.hash === base && this.#state.kind !== "conflict") return;
    if (disk && (disk.source === this.#text || !this.hasUnsavedText)) return this.#load(disk);
    clearTimeout(this.#timer);
    this.#set({ kind: "conflict", disk });
  }

  /** "mine" overwrites the disk; "disk" keeps the typed text only in the history. */
  async resolve(choice: "mine" | "disk"): Promise<void> {
    if (this.#state.kind !== "conflict") return;
    const { disk } = this.#state;
    if (choice === "mine") {
      this.#base = disk?.hash ?? null;
      // Forces a write even when the text matches what was saved before.
      this.#saved = disk?.source ?? "\0";
      this.#set({ kind: "dirty" });
      await this.flush();
      return;
    }
    if (this.#text !== disk?.source) await this.#api.keep(this.path, this.#text);
    if (disk) this.#load(disk);
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#timer);
  }

  #load(disk: PostDocument): void {
    clearTimeout(this.#timer);
    const changed = disk.source !== this.#text;
    this.#text = this.#saved = disk.source;
    this.#base = disk.hash;
    if (changed) this.#hooks.onReplace(disk.source);
    this.#set({ kind: "saved" });
  }

  async #save(): Promise<boolean> {
    while (this.hasUnsavedText) {
      const sent = this.#text;
      this.#set({ kind: "saving" });
      try {
        const saved = await this.#api.save(this.path, sent, this.#base);
        this.#base = saved.hash;
        this.#saved = sent;
      } catch (error) {
        if (error instanceof ConflictError) {
          this.#set({ kind: "conflict", disk: error.disk });
        } else {
          this.#set({ kind: "error", message: (error as Error).message });
          this.#schedule(this.#timing.retry);
        }
        return false;
      }
    }
    this.#set({ kind: "saved" });
    return true;
  }

  #schedule(delay: number): void {
    clearTimeout(this.#timer);
    if (this.#disposed) return;
    this.#timer = setTimeout(() => {
      // Saving in the middle of a Hangul syllable would store a half-typed character.
      if (this.#hooks.isComposing?.()) this.#schedule(this.#timing.composing);
      else void this.flush();
    }, delay);
  }

  async #readOrNull(): Promise<PostDocument | null> {
    try {
      return await this.#api.read(this.path);
    } catch (error) {
      if (error instanceof ConflictError) return null;
      throw error;
    }
  }

  #set(state: SaveState): void {
    this.#state = state;
    if (!this.#disposed) this.#hooks.onState(state);
  }
}

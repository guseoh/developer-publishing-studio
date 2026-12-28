import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ExternalLink, LinkResult } from "../shared/types.ts";
import { StudioError } from "./errors.ts";
import { writeAtomic } from "./files.ts";
import type { PostStore } from "./posts.ts";
import type { Project } from "./project.ts";
import { findReferences } from "./references.ts";

type Stored = { results: Record<string, LinkResult>; exceptions: Record<string, string> };
export type LinkOptions = { fetch?: typeof fetch; now?: () => number };

const FRESH = 7 * 24 * 60 * 60_000;
const TIMEOUT = 9_000;
const AT_ONCE = 4;
/** Addresses that only mean something on this computer, and the ones reserved for examples. */
const SKIPPED = /^(localhost|.*\.localhost|.*\.local|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[.*\]|(.*\.)?example\.(com|org|net))$/i;

/** The address as it is asked for, or null when there is nothing to ask. */
export function toExternal(target: string): string | null {
  if (!/^https?:\/\//i.test(target)) return null;
  try {
    const url = new URL(target);
    url.hash = "";
    return SKIPPED.test(url.hostname) ? null : url.href;
  } catch {
    return null;
  }
}

/** Links to other sites: whether they still answer, remembered for a week. */
export class Links {
  readonly #posts: PostStore;
  readonly #file: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #stored: Promise<Stored> | undefined;
  #writing: Promise<unknown> = Promise.resolve();
  /** Requests on their way, so two checks never ask for the same address. */
  readonly #asking = new Map<string, Promise<LinkResult>>();

  constructor(project: Project, posts: PostStore, dataDir: string, { fetch: request = fetch, now = Date.now }: LinkOptions = {}) {
    this.#posts = posts;
    this.#file = path.join(dataDir, "links", `${createHash("sha256").update(project.root).digest("hex").slice(0, 16)}.json`);
    this.#fetch = request;
    this.#now = now;
  }

  /** Every external link of the blog, or of one post, with what is known about it. */
  async list(post?: string): Promise<ExternalLink[]> {
    const paths = post ? [post] : (await this.#posts.list()).map((entry) => entry.path);
    const uses = new Map<string, ExternalLink["uses"]>();
    for (const entry of paths) {
      const { source } = await this.#posts.read(entry);
      for (const reference of findReferences(source)) {
        const url = toExternal(reference.target);
        if (url) uses.set(url, [...(uses.get(url) ?? []), { post: entry, line: reference.line }]);
      }
    }
    const { results, exceptions } = await this.#load();
    return [...uses].map(([url, places]) => ({
      url, uses: places,
      ...(results[url] ? { result: results[url] } : {}),
      ...(exceptions[url] !== undefined ? { exception: exceptions[url] } : {})
    }));
  }

  /** Asks for the addresses without a recent good answer, or for all of them with `again`. */
  async check(post?: string, { again = false, signal }: { again?: boolean; signal?: AbortSignal } = {}): Promise<ExternalLink[]> {
    const links = await this.list(post);
    const queue = links.filter((link) => link.exception === undefined && (again || !this.#isFresh(link.result)));
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let link = queue.shift(); link; link = queue.shift()) {
        signal?.throwIfAborted();
        const { url } = link;
        const asking = this.#asking.get(url) ?? this.#ask(url).finally(() => this.#asking.delete(url));
        this.#asking.set(url, asking);
        const result = await asking;
        link.result = result;
        await this.#change((stored) => {
          stored.results[url] = result;
        });
      }
    }));
    signal?.throwIfAborted();
    return links;
  }

  /** Accepts an address that does not answer programs. An empty reason takes that back. */
  async except(url: string, reason: string): Promise<void> {
    if (toExternal(url) !== url) throw new StudioError(400, "link", "외부 주소만 예외로 둘 수 있습니다.");
    await this.#change((stored) => {
      if (reason.trim()) stored.exceptions[url] = reason.trim();
      else delete stored.exceptions[url];
    });
  }

  #isFresh(result: LinkResult | undefined): boolean {
    return result?.state === "ok" && this.#now() - Date.parse(result.checkedAt) < FRESH;
  }

  async #ask(url: string): Promise<LinkResult> {
    let answer = await this.#request(url, "HEAD");
    // Some sites only know GET.
    if (typeof answer !== "number" || answer >= 400) answer = await this.#request(url, "GET");
    return { ...describe(answer), checkedAt: new Date(this.#now()).toISOString() };
  }

  async #request(url: string, method: string): Promise<number | string> {
    try {
      const response = await this.#fetch(url, {
        method, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT),
        headers: { "User-Agent": "Mozilla/5.0 (compatible; link-check/1.0)", Accept: "text/html,application/xhtml+xml,*/*;q=0.8" }
      });
      await response.body?.cancel();
      return response.status;
    } catch (error) {
      const { name, cause } = error as Error & { cause?: { code?: string } };
      return name === "TimeoutError" ? "timeout" : cause?.code ?? "error";
    }
  }

  #load(): Promise<Stored> {
    this.#stored ??= readFile(this.#file, "utf8").then((text) => {
      const { results, exceptions } = JSON.parse(text) as Partial<Stored>;
      return { results: { ...results }, exceptions: { ...exceptions } };
    }).catch(() => ({ results: {}, exceptions: {} }));
    return this.#stored;
  }

  async #change(change: (stored: Stored) => void): Promise<void> {
    const stored = await this.#load();
    change(stored);
    const next = this.#writing.then(() => writeAtomic(this.#file, `${JSON.stringify(stored, null, 2)}\n`));
    this.#writing = next.catch(() => undefined);
    await next;
  }
}

function describe(answer: number | string): Pick<LinkResult, "state" | "message"> {
  if (answer === "timeout") return { state: "unsure", message: "응답이 없습니다" };
  if (answer === "ENOTFOUND") return { state: "unsure", message: "사이트를 찾을 수 없습니다" };
  if (typeof answer === "string") return { state: "unsure", message: "연결하지 못했습니다" };
  if (answer < 400) return { state: "ok", message: "열립니다" };
  if (answer === 404 || answer === 410) return { state: "broken", message: `없는 페이지입니다(${answer})` };
  if (answer === 401 || answer === 403) return { state: "unsure", message: `프로그램의 접근을 막는 사이트입니다(${answer})` };
  if (answer === 429) return { state: "unsure", message: "요청이 많아 확인을 거절했습니다(429)" };
  return { state: "unsure", message: `사이트에 오류가 있습니다(${answer})` };
}

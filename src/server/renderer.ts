import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { StudioError } from "./errors.ts";
import { lastLines } from "./process.ts";
import { dependenciesInstalled, type Project } from "./project.ts";

type Answer = { id: number; html?: string; error?: string };
type Request = { resolve: (html: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

/**
 * Turns Markdown into HTML with the blog's own plugins. The blog's `render`
 * command keeps running, so that only the first answer waits for it to load.
 */
export class Renderer {
  readonly #project: Project;
  readonly #timeout: number;
  readonly #requests = new Map<number, Request>();
  #child: ChildProcess | undefined;
  #log = "";
  #id = 0;
  #closed = false;

  constructor(project: Project, timeout = 20_000) {
    this.#project = project;
    this.#timeout = timeout;
  }

  /** Loads the plugins ahead of the first request. */
  start(): void {
    if (this.#project.render) this.#child ??= this.#spawn(this.#project.render);
  }

  render(post: string, source: string): Promise<string> {
    if (!this.#project.render) return Promise.reject(new StudioError(409, "no-render", "이 블로그에는 아직 미리보기 명령이 없습니다. 블로그를 최신 main으로 업데이트해 주세요."));
    if (this.#closed) return Promise.reject(new StudioError(409, "no-project", "블로그가 닫혔습니다."));
    this.start();
    const child = this.#child!;
    const id = (this.#id += 1);
    return new Promise((resolve, reject) => {
      // A plugin that hangs would keep every later request waiting, too.
      const timer = setTimeout(() => {
        this.#log = `${this.#timeout / 1000}초 안에 끝나지 않았습니다.`;
        child.kill();
      }, this.#timeout);
      this.#requests.set(id, { resolve, reject, timer });
      child.stdin?.write(`${JSON.stringify({ id, post, source })}\n`);
    });
  }

  close(): void {
    this.#closed = true;
    this.#child?.kill();
  }

  /** The process that runs now, for tests. */
  get pid(): number | undefined {
    return this.#child?.pid;
  }

  #spawn(command: string[]): ChildProcess {
    const child = spawn(process.execPath, command.slice(1), { cwd: this.#project.root, windowsHide: true, stdio: "pipe" });
    this.#log = "";
    // The blog warns about unfinished links on every request, so only the end is kept.
    child.stderr.on("data", (chunk: Buffer) => (this.#log = (this.#log + chunk.toString("utf8")).slice(-4000)));
    child.stdin.on("error", () => { /* "close" tells why. */ });
    child.on("error", (error) => (this.#log = error.message));
    child.on("close", () => this.#ended(child));
    createInterface({ input: child.stdout }).on("line", (line) => this.#answer(line));
    return child;
  }

  #answer(line: string): void {
    let answer: Answer;
    try {
      answer = JSON.parse(line) as Answer;
    } catch {
      return;
    }
    const request = this.#take(answer.id);
    if (typeof answer.html === "string") request?.resolve(answer.html);
    else request?.reject(new StudioError(422, "markdown", answer.error ?? "본문을 해석하지 못했습니다."));
  }

  /** The next request starts it again. */
  #ended(child: ChildProcess): void {
    if (this.#child === child) this.#child = undefined;
    const reason = dependenciesInstalled(this.#project) ? lastLines(this.#log) : "블로그 폴더에서 npm ci를 먼저 실행해 주세요.";
    for (const id of [...this.#requests.keys()]) this.#take(id)?.reject(new StudioError(502, "render", `미리보기를 만들지 못했습니다. ${reason}`));
  }

  #take(id: number): Request | undefined {
    const request = this.#requests.get(id);
    this.#requests.delete(id);
    clearTimeout(request?.timer);
    return request;
  }
}

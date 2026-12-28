import type { CheckStatus, Issue } from "../shared/types.ts";
import { PROTOCOL, type Project, runCommand } from "./project.ts";

/** Runs the blog's own check command and keeps the latest result. */
export class CheckRunner {
  readonly #project: Project;
  readonly #onChange: (status: CheckStatus) => void;
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;
  #again = false;
  #closed = false;
  status: CheckStatus = { state: "idle", issues: [], urls: {} };

  constructor(project: Project, onChange: (status: CheckStatus) => void) {
    this.#project = project;
    this.#onChange = onChange;
  }

  schedule(delay = 250): void {
    if (this.#closed) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.run(), delay);
  }

  /** Changes that arrive during a run are covered by exactly one more run. */
  run(): Promise<void> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = (async () => {
      do {
        this.#again = false;
        this.#set({ ...this.status, state: "running" });
        this.#set(await this.#check());
      } while (this.#again && !this.#closed);
    })().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
  }

  #set(status: CheckStatus): void {
    this.status = status;
    if (!this.#closed) this.#onChange(status);
  }

  async #check(): Promise<CheckStatus> {
    try {
      const result = await runCommand(this.#project, "check");
      if (result.code !== 0) throw new Error(lastLines(result.stderr) || `종료 코드 ${result.code}`);
      const parsed = parseCheckOutput(result.stdout, this.#project.contentPrefix);
      return { state: "done", ...parsed };
    } catch (error) {
      // Old results stay visible, but the UI must not present them as current.
      return { ...this.status, state: "failed", message: `검사를 실행하지 못했습니다. ${(error as Error).message}` };
    }
  }
}

export function parseCheckOutput(stdout: string, contentPrefix: string): Pick<CheckStatus, "issues" | "urls"> {
  let output: { protocol?: unknown; posts?: unknown; issues?: unknown };
  try {
    output = JSON.parse(stdout) as typeof output;
  } catch {
    throw new Error("블로그의 check 명령이 JSON이 아닌 결과를 돌려주었습니다.");
  }
  if (output?.protocol !== PROTOCOL || !Array.isArray(output.posts) || !Array.isArray(output.issues)) {
    throw new Error("블로그의 check 명령 결과가 약속한 형식과 다릅니다.");
  }
  const urls: Record<string, string> = {};
  for (const post of output.posts as { path?: unknown; url?: unknown }[]) {
    if (typeof post.path === "string" && typeof post.url === "string" && /^\/(?!\/)/.test(post.url)) urls[post.path] = post.url;
  }
  const issues = (output.issues as Partial<Issue>[]).map((issue): Issue => ({
    file: String(issue.file ?? "").replace(contentPrefix, ""),
    line: Math.max(1, Number(issue.line) || 1),
    rule: String(issue.rule ?? ""),
    severity: issue.severity === "warn" ? "warn" : "block",
    message: String(issue.message ?? ""),
    ...(issue.fix ? { fix: String(issue.fix) } : {})
  }));
  return { issues, urls };
}

function lastLines(text: string): string {
  return text.trim().split("\n").slice(-6).join("\n").slice(-600);
}

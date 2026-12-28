import { tmpdir } from "node:os";
import { StudioError } from "./errors.ts";
import { type CommandResult, lastLines, runProgram } from "./process.ts";

export type Pull = {
  number: number;
  url: string;
  open: boolean;
  /** The commit on the main branch, once merged. */
  merged: string | null;
  head: string;
  /** null while GitHub is still working it out. */
  mergeable: boolean | null;
};
export type Check = { name: string; state: "running" | "passed" | "failed"; url: string };
export type MergeResult = { sha: string } | { refused: string };
export type Execute = (args: string[], input?: string) => Promise<CommandResult>;

/** GitHub answered, but refused. Anything else may work when tried again. */
export class GitHubError extends StudioError {
  readonly httpStatus: number;
  constructor(httpStatus: number, message: string) {
    super(502, "github", message);
    this.httpStatus = httpStatus;
  }
}

const execute: Execute = (args, input = "") => runProgram("gh", "gh", args, { cwd: tmpdir(), input, timeout: 60_000 });

/** Uses the GitHub CLI's login, so Studio never sees or stores a token. */
export class GitHub {
  readonly #execute: Execute;
  readonly #repository: string;

  constructor(repository: string, run: Execute = execute) {
    this.#repository = repository;
    this.#execute = run;
  }

  /** Why pull requests cannot be made from here, or null when they can. */
  async unavailable(): Promise<string | null> {
    try {
      const { permissions } = await this.#api<{ permissions?: { push?: boolean } }>("GET", "");
      return permissions?.push ? null : `GitHub CLI에 로그인한 계정은 ${this.#repository}에 쓸 수 없습니다.`;
    } catch (error) {
      const { code, message } = error as StudioError;
      if (code === "not-installed") return "GitHub CLI(gh)가 설치되어 있지 않습니다.";
      if (code === "login") return "GitHub CLI에 로그인되어 있지 않습니다. 터미널에서 gh auth login을 실행해 주세요.";
      return `GitHub에 연결하지 못했습니다. ${message}`;
    }
  }

  /** Names of the checks the branch rules ask for. */
  async requiredChecks(branch: string): Promise<string[]> {
    type Rule = { type: string; parameters?: { required_status_checks?: { context: string }[] } | null };
    const rules = await this.#api<Rule[]>("GET", `/rules/branches/${encodeURIComponent(branch)}?per_page=100`);
    return [...new Set(rules.flatMap((rule) => (rule.type === "required_status_checks" ? rule.parameters?.required_status_checks ?? [] : [])).map((check) => check.context))];
  }

  /** The latest result for each check name. */
  async checks(commit: string): Promise<Check[]> {
    type Run = { id: number; name: string; status: string; conclusion: string | null; html_url: string };
    const { check_runs: runs } = await this.#api<{ check_runs: Run[] }>("GET", `/commits/${commit}/check-runs?per_page=100`);
    const latest = new Map<string, Run>();
    for (const run of runs) if (run.id > (latest.get(run.name)?.id ?? 0)) latest.set(run.name, run);
    return [...latest.values()].map(({ name, status, conclusion, html_url: url }) => ({
      name, url: safeUrl(url),
      state: status !== "completed" ? "running" : ["success", "neutral", "skipped"].includes(conclusion ?? "") ? "passed" : "failed"
    }));
  }

  async findPull(branch: string): Promise<Pull | null> {
    const owner = this.#repository.split("/")[0];
    const [found] = await this.#api<RawPull[]>("GET", `/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
    return found ? toPull(found) : null;
  }

  async createPull(branch: string, base: string, title: string, body: string): Promise<Pull> {
    return toPull(await this.#api<RawPull>("POST", "/pulls", { title, head: branch, base, body }));
  }

  async pull(number: number): Promise<Pull> {
    return toPull(await this.#api<RawPull>("GET", `/pulls/${number}`));
  }

  async closePull(number: number): Promise<void> {
    await this.#api("PATCH", `/pulls/${number}`, { state: "closed" });
  }

  /** The step a failed GitHub Actions check stopped at, when GitHub tells. */
  async failedStep({ url }: Check): Promise<string | null> {
    const job = url.match(/\/actions\/runs\/\d+\/job\/(\d+)/)?.[1];
    if (!job) return null;
    const { steps } = await this.#api<{ steps?: { name: string; conclusion: string | null }[] }>("GET", `/actions/jobs/${job}`);
    return steps?.find((step) => step.conclusion === "failure" || step.conclusion === "timed_out")?.name ?? null;
  }

  /** Merges only if the pull request still ends at `head`, the commit that was checked. */
  async merge(number: number, head: string, title: string, message: string): Promise<MergeResult> {
    try {
      const { sha } = await this.#api<{ sha: string }>("PUT", `/pulls/${number}/merge`, { sha: head, merge_method: "squash", commit_title: title, commit_message: message });
      return { sha };
    } catch (error) {
      if (error instanceof GitHubError && [403, 405, 409, 422].includes(error.httpStatus)) return { refused: error.message };
      throw error;
    }
  }

  /** The page of a failed workflow run for this commit. */
  async failedRun(commit: string): Promise<string | null> {
    type Run = { conclusion: string | null; html_url: string };
    const { workflow_runs: runs } = await this.#api<{ workflow_runs: Run[] }>("GET", `/actions/runs?head_sha=${commit}&event=push`);
    const failed = runs.find((run) => run.conclusion === "failure" || run.conclusion === "timed_out");
    return failed ? safeUrl(failed.html_url) : null;
  }

  async #api<T>(method: string, route: string, body?: unknown): Promise<T> {
    const result = await this.#execute([
      "api", "--method", method, "-H", "Accept: application/vnd.github+json", `repos/${this.#repository}${route}`,
      ...(body === undefined ? [] : ["--input", "-"])
    ], body === undefined ? "" : JSON.stringify(body));
    if (result.code === 0) return JSON.parse(result.stdout) as T;
    const status = Number(result.stderr.match(/\(HTTP (\d{3})\)/)?.[1] ?? 0);
    if (result.code === 4 || status === 401 || /gh auth login/.test(result.stderr)) throw new StudioError(502, "login", "GitHub CLI에 로그인되어 있지 않습니다.");
    const message = lastLines(result.stderr).replace(/^gh: /, "");
    // 429 and the secondary limit pass by themselves, like a lost connection.
    if (status >= 400 && status < 500 && status !== 429 && !/rate limit/i.test(message)) throw new GitHubError(status, `GitHub: ${message}`);
    throw new StudioError(502, "network", `GitHub에 연결하지 못했습니다. ${message}`);
  }
}

type RawPull = { number: number; html_url: string; state: string; merged?: boolean; merge_commit_sha: string | null; mergeable?: boolean | null; head: { sha: string } };

function toPull(raw: RawPull): Pull {
  return {
    number: raw.number, url: safeUrl(raw.html_url), open: raw.state === "open", head: raw.head.sha,
    merged: raw.merged ? raw.merge_commit_sha : null, mergeable: raw.mergeable ?? null
  };
}

function safeUrl(url: string): string {
  return /^https:\/\//.test(url) ? url : "";
}

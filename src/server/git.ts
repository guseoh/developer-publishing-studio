import path from "node:path";
import { StudioError } from "./errors.ts";
import { lastLines, runProgram, type RunOptions } from "./process.ts";

/** Path → blob id. `null` means the file does not exist. */
export type Blobs = Map<string, string | null>;

const NETWORK = 120_000;

/** The Git commands publishing needs. None of them touches files, the index or the branch unless its comment says so. */
export class Git {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  async run(args: string[], options: Partial<RunOptions> = {}): Promise<string> {
    const result = await this.#try(args, options);
    if (result.code !== 0) throw new StudioError(502, "git", `git ${args.find((arg) => /^[a-z]/.test(arg)) ?? ""}: ${lastLines(result.stderr) || `종료 코드 ${result.code}`}`);
    return result.stdout;
  }

  #try(args: string[], options: Partial<RunOptions> = {}) {
    return runProgram("git", "git", args, {
      cwd: this.#root, ...options,
      // Never wait for a password in a terminal nobody is looking at.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", ...options.env }
    });
  }

  /** `owner/name` on GitHub, from the address written in the settings. */
  async repository(): Promise<string> {
    const { stdout } = await this.#try(["config", "--get", "remote.origin.url"]);
    const name = stdout.trim().match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/)?.[1];
    if (!name) throw new StudioError(422, "no-remote", "블로그 폴더의 origin이 GitHub 저장소가 아니라 발행할 수 없습니다.");
    return name;
  }

  async checkAuthor(): Promise<void> {
    if ((await this.#try(["var", "GIT_AUTHOR_IDENT"])).code !== 0) {
      throw new StudioError(422, "no-author", "Git에 이름과 이메일이 설정되어 있지 않습니다. git config --global user.name과 user.email을 먼저 설정해 주세요.");
    }
  }

  async defaultBranch(signal?: AbortSignal): Promise<string> {
    const output = await this.run(["ls-remote", "--symref", "origin", "HEAD"], { timeout: NETWORK, signal });
    return output.match(/^ref: refs\/heads\/(\S+)\s+HEAD$/m)?.[1] ?? "main";
  }

  /** Updates only `refs/remotes/origin/<branch>` and returns its commit. */
  async fetch(branch: string, signal?: AbortSignal): Promise<string> {
    const ref = `refs/remotes/origin/${branch}`;
    await this.run(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${branch}:${ref}`], { timeout: NETWORK, signal });
    return (await this.run(["rev-parse", ref])).trim();
  }

  async isAncestor(ancestor: string, commit: string): Promise<boolean> {
    return (await this.#try(["merge-base", "--is-ancestor", ancestor, commit])).code === 0;
  }

  async mergeBase(a: string, b: string): Promise<string | null> {
    return (await this.#try(["merge-base", a, b])).stdout.trim() || null;
  }

  /** Compare the working tree, including local commits, with the last fetched branch. */
  async postChanges(prefix: string, branch?: string) {
    const ref = `refs/remotes/origin/${branch ?? "HEAD"}`;
    const commit = await this.run(["rev-parse", "--verify", ref]).catch(async error => {
      if (branch) throw error;
      return this.run(["rev-parse", "--verify", "refs/remotes/origin/main"]);
    });
    const remote = commit.trim();
    const base = await this.mergeBase("HEAD", remote);
    const changes = async (revision: string) => {
      const paths = await this.run(["diff", "--no-renames", "--name-only", "-z", revision, "--", prefix]);
      return new Set(paths.split("\0"));
    };
    const [different, local, untracked] = await Promise.all([
      changes(remote), base ? changes(base) : Promise.resolve(null),
      this.run(["ls-files", "--others", "--exclude-standard", "-z", "--", prefix])
    ]);
    for (const file of untracked.split("\0")) {
      if (file) {
        different.add(file);
        local?.add(file);
      }
    }
    return { different, local };
  }

  /** Files of a commit under `paths`, or an empty map when there is no such commit. */
  async files(commit: string, paths: string[]): Promise<Map<string, string>> {
    const { code, stdout } = await this.#try(["ls-tree", "-r", "-z", commit, "--", ...paths]);
    if (code !== 0) return new Map();
    return new Map(stdout.split("\0").filter(Boolean).map((entry) => {
      const [info = "", file = ""] = entry.split("\t");
      return [file, info.split(" ")[2] ?? ""];
    }));
  }

  /** Files on disk under `paths`, without ignored ones. */
  async workingFiles(paths: string[]): Promise<string[]> {
    const output = await this.run(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate", "--", ...paths]);
    return output.split("\0").filter(Boolean);
  }

  /** Stores bytes the way `git add` would store them for this path. */
  async store(file: string, bytes: Uint8Array): Promise<string> {
    return (await this.run(["hash-object", "-w", "--stdin", `--path=${file}`], { input: bytes })).trim();
  }

  async read(blob: string): Promise<string> {
    return this.run(["cat-file", "blob", blob]);
  }

  /** `base` with some files replaced, built in an index of its own. */
  async tree(base: string, files: Blobs, indexFile: string): Promise<string> {
    const env = { GIT_INDEX_FILE: indexFile };
    await this.run(["read-tree", base], { env });
    const lines = [...files].map(([file, blob]) => (blob ? `100644 ${blob}\t${file}\0` : `0 ${"0".repeat(40)}\t${file}\0`));
    await this.run(["update-index", "-z", "--index-info"], { env, input: lines.join("") });
    return (await this.run(["write-tree"], { env })).trim();
  }

  async commit(tree: string, parents: string[], message: string): Promise<string> {
    return (await this.run(["commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent]), "-F", "-"], { input: message })).trim();
  }

  async push(commit: string, branch: string, signal?: AbortSignal): Promise<void> {
    await this.run(["push", "--quiet", "origin", `${commit}:refs/heads/${branch}`], { timeout: NETWORK, signal });
  }

  /** Deletes the remote branch only while it still ends at our commit. */
  async deleteRemoteBranch(branch: string, commit: string): Promise<void> {
    await this.run(["push", "--quiet", `--force-with-lease=refs/heads/${branch}:${commit}`, "origin", `:refs/heads/${branch}`], { timeout: NETWORK });
  }

  /**
   * Moves the checked-out `branch` to `origin/<branch>`. Published files already
   * have the new content, but Git sees them as local changes until they are staged.
   * Returns why it was not possible, or null.
   */
  async catchUp(branch: string, published: Blobs, hash: (file: string) => Promise<string | null>): Promise<string | null> {
    const remote = `refs/remotes/origin/${branch}`;
    const current = (await this.#try(["symbolic-ref", "--short", "-q", "HEAD"])).stdout.trim();
    if (current !== branch) return `지금 브랜치가 ${branch}이 아닙니다.`;
    if (!(await this.isAncestor("HEAD", remote))) return `로컬 ${branch}에 GitHub에 없는 커밋이 있습니다.`;
    const files = await this.files(remote, [...published.keys()]);
    const same: string[] = [];
    for (const file of published.keys()) if ((files.get(file) ?? null) === await hash(file)) same.push(file);
    // `:(literal)` keeps names like "[1].png" from being read as patterns.
    const specs = same.map((file) => `:(literal)${file}`);
    if (specs.length) await this.run(["add", "--all", "--", ...specs]);
    const merged = await this.#try(["merge", "--quiet", "--ff-only", remote]);
    if (merged.code === 0) return null;
    if (specs.length) await this.#try(["reset", "--quiet", "--", ...specs]);
    return /overwritten|local changes/i.test(merged.stderr) ? "고치던 파일과 겹치는 변경이 있습니다." : lastLines(merged.stderr);
  }

  /** A separate checkout of `commit`, without running the repository's hooks. */
  async addWorktree(folder: string, commit: string): Promise<void> {
    await this.run(["-c", `core.hooksPath=${path.join(folder, "..", "no-hooks")}`, "worktree", "add", "--quiet", "--detach", folder, commit], { timeout: NETWORK });
  }

  async forgetWorktrees(): Promise<void> {
    await this.#try(["worktree", "prune"]);
  }
}

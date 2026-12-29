// GitHub for tests: a bare repository, a site that shows what was deployed, and
// the part of `gh api` that Studio uses. Run as a program, this file is `gh`.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Execute } from "../../src/server/github.ts";
import { createBlog, type Fixture } from "./blog.ts";

type State = {
  login: boolean;
  check: "success" | "failure" | "pending";
  /** Refuse merging with this message, like a branch rule does. */
  refuse: string;
  offline: boolean;
  deploy: boolean;
  pulls: { number: number; title: string; body: string; branch: string; head: string; state: string; merged: boolean; sha: string | null }[];
};

const identity = { GIT_AUTHOR_NAME: "GitHub", GIT_AUTHOR_EMAIL: "gh@example.com", GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "gh@example.com" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...identity }, stdio: ["ignore", "pipe", "ignore"] }).trim();
const attempt = (task: () => string) => {
  try {
    return task();
  } catch {
    return "";
  }
};

function writeState(folder: string, state: State): void {
  const temporary = path.join(folder, `gh.${process.pid}.tmp`);
  writeFileSync(temporary, JSON.stringify(state));
  renameSync(temporary, path.join(folder, "gh.json"));
}

function answer(folder: string, args: string[], input: string): { code: number; stdout: string; stderr: string } {
  const origin = path.join(folder, "origin.git");
  const state = JSON.parse(readFileSync(path.join(folder, "gh.json"), "utf8")) as State;
  const method = args[args.indexOf("--method") + 1];
  const [route = "", query = ""] = args.find((arg) => arg.startsWith("repos/"))!.replace(/^repos\/test\/blog/, "").split("?");
  const parameters = new URLSearchParams(query);
  const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
  const refuse = (status: number, message: string) => ({ code: 1, stdout: JSON.stringify({ message }), stderr: `gh: ${message} (HTTP ${status})` });
  const show = (pull: State["pulls"][number]) => {
    const head = attempt(() => git(origin, "rev-parse", `refs/heads/${pull.branch}`)) || pull.head;
    return {
      number: pull.number, html_url: `https://github.com/test/blog/pull/${pull.number}`, state: pull.state, merged: pull.merged, merge_commit_sha: pull.sha,
      mergeable: pull.state !== "open" ? null : attempt(() => git(origin, "merge-tree", "--write-tree", "main", head)) !== "", head: { sha: head }
    };
  };
  const respond = () => {
    if (state.offline) return { code: 1, stdout: "", stderr: "error connecting to api.github.com" };
    if (!state.login) return { code: 4, stdout: "", stderr: "To get started with GitHub CLI, please run:  gh auth login" };
    if (route === "") return ok({ permissions: { push: true } });
    if (route === "/rules/branches/main") return ok([{ type: "deletion", parameters: null }, { type: "required_status_checks", parameters: { required_status_checks: [{ context: "validate" }] } }]);
    if (/^\/commits\/\w+\/check-runs$/.test(route)) {
      const run = { id: 7, name: "validate", status: state.check === "pending" ? "in_progress" : "completed", conclusion: state.check === "pending" ? null : state.check, html_url: "https://github.com/test/blog/actions/runs/1/job/7" };
      return ok({ check_runs: [{ ...run, id: 3, status: "completed", conclusion: "failure" }, run, { ...run, id: 8, name: "other", status: "queued", conclusion: null }] });
    }
    if (route === "/actions/runs") return ok({ workflow_runs: [] });
    if (route === "/actions/jobs/7") return ok({ steps: [{ name: "Check content", conclusion: "success" }, { name: "Run browser checks", conclusion: "failure" }, { name: "Smoke test", conclusion: "skipped" }] });
    if (route === "/pulls" && method === "GET") return ok(state.pulls.filter((pull) => pull.state === "open" && `test:${pull.branch}` === parameters.get("head")).map(show));
    if (route === "/pulls" && method === "POST") {
      const { title, body, head: branch } = JSON.parse(input) as { title: string; body: string; head: string };
      const pull = { number: state.pulls.length + 1, title, body, branch, head: git(origin, "rev-parse", `refs/heads/${branch}`), state: "open", merged: false, sha: null };
      state.pulls.push(pull);
      writeState(folder, state);
      return ok(show(pull));
    }
    const pull = state.pulls[Number(route.match(/^\/pulls\/(\d+)/)?.[1]) - 1];
    if (!pull) return refuse(404, "Not Found");
    if (route.endsWith("/merge")) {
      const wanted = JSON.parse(input) as { sha: string; commit_title: string };
      if (state.refuse) return refuse(405, state.refuse);
      if (wanted.sha !== show(pull).head.sha) return refuse(409, "Head branch was modified. Review and try the merge again.");
      mergePull(origin, pull, wanted.commit_title);
      writeState(folder, state);
      return ok({ sha: pull.sha, merged: true });
    }
    if (method === "PATCH") {
      pull.head = show(pull).head.sha;
      pull.state = (JSON.parse(input) as { state: string }).state;
      writeState(folder, state);
    }
    return ok(show(pull));
  };
  // Requests that change nothing must not write the state: the test may be changing it.
  appendFileSync(path.join(folder, "calls.log"), `${method} ${route}\n`);
  return respond();
}

function mergePull(origin: string, pull: State["pulls"][number], title: string): void {
  const tree = git(origin, "merge-tree", "--write-tree", "main", `refs/heads/${pull.branch}`);
  pull.head = git(origin, "rev-parse", `refs/heads/${pull.branch}`);
  pull.sha = git(origin, "commit-tree", tree, "-p", "main", "-m", title);
  git(origin, "update-ref", "refs/heads/main", pull.sha);
  pull.merged = true;
  pull.state = "closed";
}

export type Remote = {
  blog: Fixture;
  execute: Execute;
  /** Prepares the mock CLI only for tests that start Studio itself. */
  cliEnvironment: () => Promise<NodeJS.ProcessEnv>;
  state: () => State;
  change: (values: Partial<State>) => void;
  /** Requests that `gh` received. */
  calls: () => string;
  /** Runs Git in the blog folder. */
  git: (...args: string[]) => string;
  /** Runs Git in the repository on "GitHub". */
  origin: (...args: string[]) => string;
  /** Commits files directly to the main branch on "GitHub". */
  commit: (files: Record<string, string>) => string;
  /** Merges on the website, without Studio. */
  merge: (number: number) => void;
  remove: () => Promise<void>;
};

/** A blog whose files are all committed and on GitHub. `make` gets the address its settings must name. */
export async function createRemote(make: Record<string, string | Uint8Array> | ((deployMeta: string) => Promise<Fixture>)): Promise<Remote> {
  let origin = "";
  let change: Remote["change"];
  let state: Remote["state"];
  const server = createServer((request, response) => {
    if (!request.url?.startsWith("/deploy-meta.json")) return response.end("page");
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ sha: state().deploy ? git(origin, "rev-parse", "main") : "0".repeat(40) }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const deployMeta = `http://127.0.0.1:${(server.address() as AddressInfo).port}/deploy-meta.json`;
  const blog = typeof make === "function" ? await make(deployMeta) : await createBlog(make, deployMeta);
  const folder = path.dirname(blog.root);
  origin = path.join(folder, "origin.git");
  const file = path.join(folder, "gh.json");
  state = () => JSON.parse(readFileSync(file, "utf8")) as State;
  change = (values) => writeState(folder, { ...state(), ...values });
  writeFileSync(path.join(folder, "calls.log"), "");
  writeState(folder, { login: true, check: "success", refuse: "", offline: false, deploy: true, pulls: [] });

  const local = (...args: string[]) => git(blog.root, ...args);
  git(folder, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  local("init", "--quiet", "--initial-branch=main");
  for (const [key, value] of Object.entries({ "user.name": "글쓴이", "user.email": "me@example.com", "remote.origin.url": "https://github.com/test/blog.git", "remote.origin.fetch": "+refs/heads/*:refs/remotes/origin/*", [`url.${origin.split(path.sep).join("/")}.insteadOf`]: "https://github.com/test/blog.git" })) local("config", key, value);
  local("add", "--all");
  local("commit", "--quiet", "-m", "처음");
  local("push", "--quiet", "origin", "main");

  return {
    blog, state, change, git: local, calls: () => readFileSync(path.join(folder, "calls.log"), "utf8"), origin: (...args) => git(origin, ...args),
    cliEnvironment: async () => {
      const bin = path.join(folder, "bin");
      await mkdir(bin);
      const env = {
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        FAKE_GITHUB: folder,
        FAKE_GITHUB_NODE: process.execPath,
        FAKE_GITHUB_SCRIPT: fileURLToPath(import.meta.url)
      };
      if (process.platform === "win32") {
        const compiler = path.join(process.env.SystemRoot!, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
        execFileSync(compiler, ["/nologo", "/target:exe", `/out:${path.join(bin, "gh.exe")}`, fileURLToPath(new URL("./gh.cs", import.meta.url))], { windowsHide: true });
      } else {
        await writeFile(path.join(bin, "gh"), '#!/bin/sh\nexec "$FAKE_GITHUB_NODE" "$FAKE_GITHUB_SCRIPT" "$@"\n', { mode: 0o755 });
      }
      return env;
    },
    execute: async (args, input = "") => answer(folder, args, input),
    commit: (files) => {
      const index = { ...process.env, ...identity, GIT_INDEX_FILE: path.join(folder, "remote.index") };
      const run = (args: string[], input = "") => execFileSync("git", args, { cwd: origin, encoding: "utf8", env: index, input }).trim();
      run(["read-tree", "main"]);
      for (const [name, text] of Object.entries(files)) run(["update-index", "--add", "--cacheinfo", `100644,${run(["hash-object", "-w", "--stdin"], text)},${name}`]);
      const commit = run(["commit-tree", run(["write-tree"]), "-p", "main", "-m", "다른 변경"]);
      run(["update-ref", "refs/heads/main", commit]);
      return commit;
    },
    merge: (number) => {
      const value = state();
      mergePull(origin, value.pulls[number - 1]!, "직접 병합");
      change({ pulls: value.pulls });
    },
    remove: async () => {
      server.closeAllConnections();
      server.close();
      await blog.remove();
    }
  };
}

if (process.env.FAKE_GITHUB && process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const { code, stdout, stderr } = answer(process.env.FAKE_GITHUB, args, args.includes("--input") ? readFileSync(0, "utf8") : "");
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = code;
}

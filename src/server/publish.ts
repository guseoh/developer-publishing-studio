import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readFile, rm, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { setField } from "../shared/frontmatter.ts";
import type { Issue, PublishRun, PublishStep } from "../shared/types.ts";
import { parseCheckOutput } from "./checks.ts";
import { StudioError } from "./errors.ts";
import { writeAtomic } from "./files.ts";
import { type Blobs, Git } from "./git.ts";
import { GitHub, GitHubError, type Pull } from "./github.ts";
import type { Links } from "./links.ts";
import { type PostStore, readSummary } from "./posts.ts";
import { lastLines } from "./process.ts";
import { type Project, runCommand } from "./project.ts";
import { FileIndex, findReferences, renameReferences } from "./references.ts";
import { decode, restoreFormat, toEditorText } from "./text.ts";

/** What has to survive a restart. Only `run` is shown to the browser. */
type Entry = {
  run: PublishRun;
  mainBranch: string;
  /** The main branch commit the files were compared with. */
  base: string;
  tree: string;
  /** What will be on the main branch. */
  blobs: [string, string | null][];
  /** The same files as they were on disk when they were checked. */
  local: [string, string | null][];
  branch?: string;
  commit?: string;
  /** The commit the branch on GitHub ends at. */
  pushed?: string;
  merged?: string;
};
type Stored = { entries: Entry[]; /** Last published version of each file. */ published: Record<string, string> };

export type PublishOptions = { github?: (repository: string) => GitHub; poll?: number; /** Checks links to other sites when given. */ links?: Links };

const MINUTE = 60_000;
const DEPLOY_SLOW = 10 * MINUTE;
const GIVE_UP = 60 * MINUTE;

/** Takes a post from the blog folder to the public site through a pull request. */
export class Publisher {
  readonly #project: Project;
  readonly #posts: PostStore;
  readonly #git: Git;
  readonly #folder: string;
  readonly #onChange: (runs: PublishRun[]) => void;
  readonly #makeGitHub: (repository: string) => GitHub;
  readonly #poll: number;
  readonly #links: Links | undefined;
  readonly #tasks = new Map<string, { stop: AbortController; work: Promise<void> }>();
  /** Runs the person agreed to since Studio started. */
  readonly #agreed = new Set<string>();
  #github: GitHub | undefined;
  #stored: Stored = { entries: [], published: {} };
  #writing: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(project: Project, posts: PostStore, dataDir: string, onChange: (runs: PublishRun[]) => void, { github = (name) => new GitHub(name), poll = 10_000, links }: PublishOptions = {}) {
    this.#links = links;
    this.#project = project;
    this.#posts = posts;
    this.#git = new Git(project.root);
    this.#folder = path.join(dataDir, "publish", createHash("sha256").update(project.root).digest("hex").slice(0, 16));
    this.#onChange = onChange;
    this.#makeGitHub = github;
    this.#poll = poll;
  }

  get runs(): PublishRun[] {
    return this.#stored.entries.map((entry) => entry.run);
  }

  /** Picks up what was going on when Studio was closed. */
  async start(): Promise<void> {
    this.#stored = await readFile(this.#file, "utf8").then((text) => JSON.parse(text) as Stored, () => this.#stored);
    for (const entry of [...this.#stored.entries]) {
      await this.#removeCheckout(entry);
      const { run } = entry;
      if (!entry.commit) this.#drop(entry);
      else if (["check", "build"].includes(run.step)) this.#notUpdated(entry);
      else if (run.step === "push" && run.state === "running") {
        this.#update(entry, { state: "failed", message: "브랜치를 올리는 중에 Studio가 종료됐습니다.", retry: ["resume"] });
      } else if (run.state === "running" || run.state === "waiting") this.#drive(entry);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    await Promise.all([...this.#tasks.keys()].map((id) => this.#stop(id)));
    await this.#writing;
  }

  /** Checks and builds exactly what would be published. Returns at once; progress arrives as events. */
  async prepare(post: string): Promise<PublishRun> {
    if (!this.#project.publish) throw new StudioError(422, "publish-config", "이 블로그에는 발행 설정이 없습니다. 블로그를 최신 main으로 업데이트해 주세요.");
    const { source } = await this.#posts.read(post);
    const { title } = readSummary(source, post);
    const existing = this.#stored.entries.find((entry) => entry.run.post === post);
    if (existing && ["running", "confirm", "waiting"].includes(existing.run.state)) throw new StudioError(409, "publishing", "이 글은 이미 발행하고 있습니다. 끝난 뒤에 다시 발행해 주세요.");
    if (this.#stored.entries.some((entry) => entry.run.state === "running" && ["check", "build"].includes(entry.run.step))) {
      throw new StudioError(409, "publishing", "다른 글을 확인하고 있습니다. 끝난 뒤에 다시 눌러 주세요.");
    }
    // A pull request that did not pass gets another commit instead of a second pull request.
    const again = existing?.commit && !existing.merged ? existing : undefined;
    if (existing && !again) this.#drop(existing);
    const entry: Entry = again ?? { run: { id: runId(post), post, title, step: "check", state: "running", files: [], commitMessage: "", notes: [] }, mainBranch: "", base: "", tree: "", blobs: [], local: [] };
    if (!again) this.#stored.entries.push(entry);
    this.#update(entry, { step: "check", state: "running", title, notes: [] });
    this.#start(entry, (signal) => this.#prepare(entry, signal));
    return entry.run;
  }

  /** The person has seen the changes and agrees to publish them. */
  async approve(id: string, message: string): Promise<PublishRun> {
    const entry = this.#entry(id);
    if (entry.run.state !== "review") throw new StudioError(409, "publishing", "지금은 발행할 수 없는 상태입니다.");
    if (!message.trim()) throw new StudioError(400, "message", "커밋 메시지를 입력해 주세요.");
    this.#update(entry, { step: "push", state: "running", commitMessage: message.trim() });
    try {
      for (const [file, blob] of entry.local) {
        if (await this.#localBlob(file) !== blob) throw new StudioError(409, "changed", `확인한 뒤에 파일이 바뀌었습니다: ${file}`);
      }
      const previous = entry.commit;
      // A newer main branch is merged in, which also settles a conflict in the pull request.
      const parents = !previous ? [entry.base] : await this.#git.isAncestor(entry.base, previous) ? [previous] : [previous, entry.base];
      entry.commit = await this.#git.commit(entry.tree, parents, `${entry.run.commitMessage}\n`);
      entry.branch ??= `post/${entry.run.id}`;
    } catch (error) {
      this.#update(entry, { step: "check", state: "failed", message: (error as Error).message, retry: ["prepare"] });
      return entry.run;
    }
    this.#agreed.add(id);
    this.#drive(entry);
    return entry.run;
  }

  /** Repeats the step that failed, or merges after a restart. */
  resume(id: string): PublishRun {
    const entry = this.#entry(id);
    const { state, retry } = entry.run;
    if (state === "confirm") this.#agreed.add(id);
    else if (state !== "failed" || !retry?.includes("resume")) throw new StudioError(409, "publishing", "지금은 다시 시도할 수 없는 상태입니다.");
    this.#drive(entry);
    return entry.run;
  }

  /** Stops before anything was pushed, or stops watching what is already on GitHub. `closePull` takes that back, too. */
  async cancel(id: string, { closePull = false } = {}): Promise<void> {
    const entry = this.#entry(id);
    if (closePull) {
      if (entry.run.state !== "failed" || entry.merged) throw new StudioError(409, "publishing", "지금은 PR을 닫을 수 없는 상태입니다.");
      if (await this.#withdraw(entry)) this.#drop(entry);
      return;
    }
    const { state, step } = entry.run;
    if (state === "running" && !["check", "build"].includes(step)) throw new StudioError(409, "publishing", "이미 GitHub에 올렸습니다. 멈추려면 GitHub에서 PR을 닫아 주세요.");
    const updating = entry.commit && (state === "review" || state === "running");
    await this.#stop(id);
    if (updating) this.#notUpdated(entry);
    else this.#drop(entry);
  }

  /** Closes the pull request and deletes the branch. False when it turns out to be merged already. */
  async #withdraw(entry: Entry): Promise<boolean> {
    const { run, branch } = entry;
    if (!branch) return true;
    const github = await this.#connect();
    const pull = run.pull ? await github.pull(run.pull.number) : await github.findPull(branch);
    if (pull?.merged) {
      this.#merged(entry, pull.merged);
      this.#drive(entry);
      return false;
    }
    const ours = entry.pushed ?? entry.commit!;
    if (pull?.open) {
      if (pull.head !== ours) throw new StudioError(409, "publishing", "PR에 Studio가 올리지 않은 커밋이 있어 닫지 않았습니다. GitHub에서 확인해 주세요.");
      await github.closePull(pull.number);
    }
    if (!await this.#deleteBranch(branch, ours)) throw new StudioError(502, "git", `GitHub의 ${branch} 브랜치를 지우지 못했습니다. 다시 시도해 주세요.`);
    return true;
  }

  /** The post as it is on the main branch, and as it will be. */
  async comparison(id: string): Promise<{ before: string; after: string }> {
    const entry = this.#entry(id);
    const file = this.#project.contentPrefix + entry.run.post;
    const read = async (blob: string | null | undefined) => (blob ? toEditorText(await this.#git.read(blob)) : "");
    const [before, after] = await Promise.all([this.#git.files(entry.base, [file]).then((files) => read(files.get(file))), read(new Map(entry.blobs).get(file))]);
    return { before, after };
  }

  // Preparing

  async #prepare(entry: Entry, signal: AbortSignal): Promise<void> {
    const { run } = entry;
    const github = await this.#connect();
    await this.#git.checkAuthor();
    entry.mainBranch = await this.#git.defaultBranch(signal);
    entry.base = await this.#git.fetch(entry.mainBranch, signal);
    const { before, removedLine } = await this.#collect(entry);
    signal.throwIfAborted();
    const files: PublishRun["files"] = entry.blobs.map(([file, blob]) => ({ path: file, change: !blob ? "deleted" : before.has(file) ? "modified" : "added" }));
    const isNew = !before.has(this.#project.contentPrefix + run.post);
    this.#update(entry, { step: "check", state: "running", files, commitMessage: `post: ${run.title}${isNew ? "" : " 수정"}` });

    const manual = await github.unavailable();
    // The result is shown after the temporary folder is gone, so checking again never meets it.
    const result = await this.#verify(entry, removedLine, signal).finally(() => this.#removeCheckout(entry));
    signal.throwIfAborted();
    delete entry.run.manual;
    this.#update(entry, { ...result, ...(manual && result.state === "review" ? { manual } : {}) });
  }

  async #verify(entry: Entry, removedLine: number, signal: AbortSignal): Promise<Partial<PublishRun> & Pick<PublishRun, "state">> {
    const { run } = entry;
    const { files } = run;
    const checkout = this.#checkout(entry);
    await mkdir(this.#folder, { recursive: true });
    const index = path.join(this.#folder, `${run.id}.index`);
    entry.tree = await this.#git.tree(entry.base, new Map(entry.blobs), index).finally(() => rm(index, { force: true }));
    await this.#git.addWorktree(checkout, await this.#git.commit(entry.tree, [entry.base], "studio: check\n"));
    await symlink(path.join(this.#project.root, "node_modules"), path.join(checkout, "node_modules"), "junction");
    signal.throwIfAborted();

    const result = await runCommand(this.#project, "check", [], "", { cwd: checkout, signal, timeout: MINUTE });
    if (result.code !== 0) throw new StudioError(502, "command", `검사를 실행하지 못했습니다. ${lastLines(result.stderr)}`);
    const { issues, urls } = parseCheckOutput(result.stdout, this.#project.contentPrefix);
    const blocking = issues.filter((issue) => issue.severity === "block" && (issue.file === run.post || files.some((file) => file.path === issue.file)))
      // The checked text lacks the "draft" line, which the editor still shows.
      .map((issue) => (issue.file === run.post && removedLine && issue.line >= removedLine ? { ...issue, line: issue.line + 1 } : issue));
    blocking.push(...await this.#checkLinks(entry, signal));
    if (blocking.length) return { step: "check", state: "failed", message: "고쳐야 발행할 수 있는 문제가 있습니다.", issues: blocking, retry: ["prepare"] };

    const url = urls[run.post] && new URL(urls[run.post]!, this.#publish.deployMeta).href;
    this.#update(entry, { step: "build", state: "running", ...(url ? { url } : {}) });
    const changed = files.filter((file) => file.change !== "deleted").map((file) => file.path);
    const built = await runCommand(this.#project, "verify", changed, "", { cwd: checkout, signal, timeout: 10 * MINUTE });
    if (built.code !== 0) {
      const outdated = await this.#dependenciesDiffer(entry.base);
      return {
        step: "build", state: "failed", retry: ["prepare"], log: [lastLines(built.stdout, 15, 3000), lastLines(built.stderr, 25, 5000)].filter(Boolean).join("\n"),
        message: outdated ? `빌드하지 못했습니다. 설치된 패키지가 GitHub의 ${entry.mainBranch}과 다릅니다. 블로그 폴더에서 git pull과 npm ci를 실행한 뒤 다시 확인해 주세요.` : "발행 전 검사나 빌드에 실패했습니다."
      };
    }
    return { step: "build", state: "review" };
  }

  /** Pages that are gone stop the post. Sites that give no clear answer are only named. */
  async #checkLinks(entry: Entry, signal: AbortSignal): Promise<Issue[]> {
    const links = (await this.#links?.check(entry.run.post, { signal }) ?? []).filter((link) => link.exception === undefined);
    const unsure = links.filter((link) => link.result?.state === "unsure");
    if (unsure.length) this.#note(entry, `확인하지 못한 외부 링크가 ${unsure.length}개 있습니다. 발행을 막지는 않습니다: ${unsure.slice(0, 3).map((link) => link.url).join(", ")}${unsure.length > 3 ? " …" : ""}`);
    return links.filter((link) => link.result?.state === "broken").flatMap((link) => link.uses.map(({ post, line }): Issue => ({
      file: post, line, rule: "external-link", severity: "block", message: `${link.result!.message}: ${link.url}`
    })));
  }

  /** Decides which files belong to this post. `before` is what the main branch has now. */
  async #collect(entry: Entry): Promise<{ before: Map<string, string>; removedLine: number }> {
    const { contentPrefix, files: special } = this.#project;
    const { paths } = this.#publish;
    const post = contentPrefix + entry.run.post;
    if (!paths.some((allowed) => post.startsWith(allowed))) throw new StudioError(422, "publishable", "이 글의 폴더는 발행할 수 있는 경로가 아닙니다.");

    const head = "HEAD";
    const start = await this.#git.mergeBase(head, entry.base) ?? head;
    const [base, ...known] = await Promise.all([entry.base, start, head].map((commit) => this.#git.files(commit, paths)));
    const raw = decode(await readFile(path.join(this.#project.root, post)));
    const source = toEditorText(raw);
    const { draft, series } = readSummary(source, entry.run.post);
    const text = draft ? setField(source, "draft", undefined) : source;

    const before = base!.get(post);
    const previous = before ? toEditorText(await this.#git.read(before)) : "";
    const wanted: Blobs = new Map([[post, await this.#git.store(post, Buffer.from(restoreFormat(raw, text), "utf8"))]]);
    const local: Blobs = new Map([[post, await this.#localBlob(post)]]);
    const add = async (file: string) => {
      const blob = await this.#localBlob(file);
      wanted.set(file, blob);
      local.set(file, blob);
    };

    const onDisk = (await this.#git.workingFiles([contentPrefix])).filter((file) => existsSync(path.join(this.#project.root, file)));
    const inBase = [...base!.keys()].filter((file) => file.startsWith(contentPrefix));
    const used = this.#uses(source, entry.run.post, onDisk);
    const gone = [...this.#uses(previous, entry.run.post, inBase)].filter((file) => !onDisk.includes(file));
    const carried = new Set<string>();
    for (const file of gone) {
      const { posts, renamed, keep } = await this.#othersUsing(file, post, base!, onDisk, used);
      if (renamed) await add(renamed);
      if (!keep) await add(file);
      for (const [other, blob] of posts) {
        wanted.set(other, blob);
        carried.add(other);
      }
    }
    if (carried.size) this.#note(entry, `이미지 이름이 바뀌어, 같은 이미지를 쓰는 다른 글 ${carried.size}개의 이미지 주소도 함께 고칩니다. 그 글의 다른 수정은 올라가지 않습니다.`);

    const seriesFile = special.series && path.relative(this.#project.root, special.series).split(path.sep).join("/");
    for (const file of new Set([...base!.keys(), ...await this.#git.workingFiles(paths)])) {
      if (file.endsWith(".md")) continue;
      if (file.startsWith(contentPrefix) ? used.has(file) : file !== seriesFile || series !== undefined) await add(file);
    }
    for (const [file, blob] of [...wanted]) {
      const remote = base!.get(file) ?? null;
      if (remote === blob) {
        wanted.delete(file);
        continue;
      }
      // Made from the version on the main branch, so there is nothing to lose.
      if (carried.has(file)) continue;
      const versions = [...known.map((files) => files.get(file) ?? null), this.#stored.published[file] ?? null];
      if (!versions.includes(remote)) {
        // Not edited here, only older: the newer one on the main branch stays.
        if (file !== post && versions.includes(blob)) {
          wanted.delete(file);
          continue;
        }
        throw new StudioError(409, "remote-changed", `GitHub의 ${entry.mainBranch}에서 이 파일이 따로 바뀌었습니다: ${file}\n블로그 폴더에서 git pull로 합친 뒤 다시 확인해 주세요.`);
      }
    }
    if (!wanted.size) throw new StudioError(409, "unchanged", `GitHub의 ${entry.mainBranch}과 같아서 발행할 내용이 없습니다.`);
    entry.blobs = [...wanted];
    entry.local = [...local];
    const lines = text.split("\n");
    return { before: base!, removedLine: draft ? source.split("\n").findIndex((line, index) => line !== lines[index]) + 1 : 0 };
  }

  /** The files a post refers to, out of `files`. All paths start at the repository. */
  #uses(source: string, post: string, files: string[]): Set<string> {
    const { contentPrefix } = this.#project;
    const index = new FileIndex(files.map((file) => file.slice(contentPrefix.length)));
    return new Set(findReferences(source).flatMap((reference) => index.resolve(reference, post) ?? []).map((file) => contentPrefix + file));
  }

  /**
   * Other published posts that still need an image which is gone here. When it was
   * renamed, they are published with the new name, because the site cannot be built
   * with only half of a rename. Otherwise the image stays on the main branch.
   */
  async #othersUsing(image: string, post: string, base: Map<string, string>, onDisk: string[], used: Set<string>): Promise<{ posts: Blobs; renamed?: string; keep: boolean }> {
    const { contentPrefix } = this.#project;
    const inBase = [...base.keys()].filter((file) => file.startsWith(contentPrefix));
    const others = new Map<string, string>();
    for (const file of inBase) {
      if (!file.endsWith(".md") || file === post) continue;
      const raw = await this.#git.read(base.get(file)!);
      if (this.#uses(toEditorText(raw), file.slice(contentPrefix.length), inBase).has(image)) others.set(file, raw);
    }
    if (!others.size) return { posts: new Map(), keep: false };

    let renamed: string | undefined;
    const candidates = onDisk.filter((file) => path.posix.extname(file) === path.posix.extname(image));
    for (const file of candidates.sort((a, b) => Number(used.has(b)) - Number(used.has(a)))) {
      if (await this.#localBlob(file) === base.get(image)) {
        renamed = file;
        break;
      }
    }
    if (!renamed) return { posts: new Map(), keep: true };
    const relative = (file: string) => file.slice(contentPrefix.length);
    const changed = renameReferences(new Map([...others].map(([file, raw]) => [relative(file), toEditorText(raw)])), inBase.map(relative), relative(image), relative(renamed));
    const posts: Blobs = new Map();
    for (const [file, text] of changed) {
      const target = contentPrefix + file;
      posts.set(target, await this.#git.store(target, Buffer.from(restoreFormat(others.get(target)!, text), "utf8")));
    }
    return { posts, renamed, keep: false };
  }

  async #localBlob(file: string): Promise<string | null> {
    const bytes = await readFile(path.join(this.#project.root, file)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    return bytes && this.#git.store(file, bytes);
  }

  async #dependenciesDiffer(base: string): Promise<boolean> {
    const file = "package-lock.json";
    return ((await this.#git.files(base, [file])).get(file) ?? null) !== await this.#localBlob(file);
  }

  // Publishing

  #drive(entry: Entry): void {
    this.#update(entry, { state: "running" });
    this.#start(entry, async (signal) => {
      const github = await this.#connect();
      // Each step moves `step` on or changes `state`, so a restart continues at the right place.
      while (entry.run.state === "running" || entry.run.state === "waiting") {
        switch (entry.run.step) {
          case "push": await this.#push(entry, signal); break;
          case "pull": await this.#openPull(entry, github, signal); break;
          case "validate": await this.#validate(entry, github, signal); break;
          case "merge": await this.#merge(entry, github, signal); break;
          case "deploy": await this.#deploy(entry, github, signal); break;
          default: throw new StudioError(500, "step", "발행 상태를 알 수 없습니다.");
        }
      }
    });
  }

  async #push(entry: Entry, signal: AbortSignal): Promise<void> {
    await this.#git.push(entry.commit!, entry.branch!, signal);
    entry.pushed = entry.commit!;
    this.#update(entry, { step: "pull", state: "running", pushed: true });
  }

  /** The post was merged, so the local file stops being a draft too. */
  async #clearDraft(entry: Entry): Promise<void> {
    try {
      const { source, hash } = await this.#posts.read(entry.run.post);
      if (readSummary(source, entry.run.post).draft) await this.#posts.save(entry.run.post, setField(source, "draft", undefined), hash);
    } catch {
      this.#note(entry, "이 컴퓨터의 글에서 초안 표시를 지우지 못했습니다. 글 정보에서 직접 꺼 주세요.");
    }
  }

  async #openPull(entry: Entry, github: GitHub, signal: AbortSignal): Promise<void> {
    const { run } = entry;
    if (run.pull) return this.#update(entry, { step: "validate", state: "running" });
    const manual = await github.unavailable();
    if (manual) {
      const url = `https://github.com/${await this.#git.repository()}/compare/${entry.mainBranch}...${encodeURIComponent(entry.branch!)}?expand=1`;
      this.#update(entry, { state: "waiting", manual, message: `${manual} 브랜치는 올렸습니다. GitHub에서 PR을 만들고 병합하면 이어서 배포를 확인합니다.`, link: { label: "GitHub에서 PR 만들기", url } });
      return this.#watchMain(entry, signal);
    }
    delete entry.run.manual;
    const [title = "", ...rest] = run.commitMessage.split("\n");
    const files = run.files.map((file) => `- ${{ added: "추가", modified: "수정", deleted: "삭제" }[file.change]}: \`${file.path}\``);
    const body = [rest.join("\n").trim(), files.join("\n"), "Developer Publishing Studio에서 발행했습니다."].filter(Boolean).join("\n\n");
    const pull = await github.findPull(entry.branch!) ?? await github.createPull(entry.branch!, entry.mainBranch, title, body);
    this.#update(entry, { step: "validate", state: "running", pull: { number: pull.number, url: pull.url } });
  }

  async #validate(entry: Entry, github: GitHub, signal: AbortSignal): Promise<void> {
    const required = await this.#patiently(entry, signal, () => github.requiredChecks(entry.mainBranch));
    const started = Date.now();
    for (;;) {
      const [pull, checks] = await this.#patiently(entry, signal, () => Promise.all([github.pull(entry.run.pull!.number), github.checks(entry.commit!)]));
      if (this.#settled(entry, pull)) return;
      // Without a rule, every check has to pass, and there has to be one.
      const relevant = required.length ? checks.filter((check) => required.includes(check.name)) : checks;
      const failed = relevant.find((check) => check.state === "failed");
      if (failed) {
        const step = await github.failedStep(failed).catch(() => null);
        signal.throwIfAborted();
        return this.#update(entry, {
          state: "failed", retry: ["prepare", "resume"], link: { label: "실패한 검사 보기", url: failed.url || pull.url },
          message: `GitHub 검사(${failed.name})에 실패해 병합하지 않았습니다.${step ? ` 실패한 단계: ${step}.` : ""}\n글 검사와 빌드는 이 컴퓨터에서 통과했으므로 글이 아니라 블로그의 테스트가 원인일 수 있습니다. 글이나 블로그를 고친 뒤 다시 확인하면 같은 PR에 올립니다.`
        });
      }
      if (relevant.length >= Math.max(1, required.length) && relevant.every((check) => check.state === "passed")) {
        return this.#update(entry, { step: "merge", state: this.#agreed.has(entry.run.id) ? "running" : "confirm" });
      }
      if (Date.now() - started > GIVE_UP) {
        return this.#update(entry, { state: "failed", retry: ["resume"], message: "GitHub 검사가 한 시간이 지나도 끝나지 않았습니다.", link: { label: "PR 보기", url: pull.url } });
      }
      await this.#pause(signal);
    }
  }

  async #merge(entry: Entry, github: GitHub, signal: AbortSignal): Promise<void> {
    const { run } = entry;
    if (!this.#agreed.has(run.id)) return this.#update(entry, { state: "confirm" });
    const [title = "", ...rest] = run.commitMessage.split("\n");
    let refused = "";
    // GitHub needs a moment after the last check before it allows the merge.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (attempt) await this.#pause(signal);
      const pull = await this.#patiently(entry, signal, () => github.pull(run.pull!.number));
      if (this.#settled(entry, pull)) return;
      const result = await this.#patiently(entry, signal, () => github.merge(pull.number, entry.commit!, `${title} (#${pull.number})`, rest.join("\n").trim()));
      if ("sha" in result) return this.#merged(entry, result.sha);
      refused = result.refused;
    }
    this.#update(entry, { state: "waiting", message: `GitHub이 병합을 거절했습니다. PR에서 직접 병합하면 이어서 배포를 확인합니다.\n${refused}`, link: { label: "PR에서 병합하기", url: run.pull!.url } });
    for (;;) {
      await this.#pause(signal);
      if (this.#settled(entry, await this.#patiently(entry, signal, () => github.pull(run.pull!.number)))) return;
    }
  }

  /** Handles a pull request that was merged, closed or changed by someone else. */
  #settled(entry: Entry, pull: Pull): boolean {
    const link = { label: "PR 보기", url: pull.url };
    if (pull.merged) {
      this.#merged(entry, pull.merged);
    } else if (!pull.open) {
      // A closed pull request is not reused.
      delete entry.commit;
      delete entry.branch;
      delete entry.pushed;
      const { pull: _pull, pushed: _pushed, ...run } = entry.run;
      entry.run = run;
      this.#update(entry, { state: "failed", message: "PR이 병합되지 않고 닫혔습니다. 발행되지 않았습니다.", link, retry: ["prepare"] });
    } else if (pull.head !== entry.commit) {
      this.#update(entry, { state: "failed", message: "PR에 Studio가 확인하지 않은 커밋이 있어 멈췄습니다. PR에서 직접 병합해 주세요.", link, retry: ["resume"] });
    } else if (pull.mergeable === false) {
      this.#update(entry, { state: "failed", message: `GitHub의 ${entry.mainBranch}과 충돌해 병합하지 않았습니다. 다시 확인하면 최신 ${entry.mainBranch}에 맞춰 같은 PR에 올립니다.`, link, retry: ["prepare"] });
    } else {
      return false;
    }
    return true;
  }

  /** Without the GitHub CLI, the main branch itself shows when the post was merged. */
  async #watchMain(entry: Entry, signal: AbortSignal): Promise<void> {
    for (;;) {
      await this.#pause(signal);
      const commit = await this.#patiently(entry, signal, () => this.#git.fetch(entry.mainBranch, signal));
      const files = await this.#git.files(commit, entry.blobs.map(([file]) => file));
      if (entry.blobs.every(([file, blob]) => (files.get(file) ?? null) === blob)) return this.#merged(entry, commit);
    }
  }

  #merged(entry: Entry, commit: string): void {
    entry.merged = commit;
    delete entry.run.pushed;
    for (const [file, blob] of entry.blobs) {
      if (blob) this.#stored.published[file] = blob;
      else delete this.#stored.published[file];
    }
    this.#update(entry, { step: "deploy", state: "running" });
  }

  async #deploy(entry: Entry, github: GitHub, signal: AbortSignal): Promise<void> {
    const merged = entry.merged!;
    await this.#tidy(entry, signal);
    const started = Date.now();
    const actions = `https://github.com/${await this.#git.repository()}/actions`;
    for (;;) {
      const deployed = await this.#deployedCommit(signal);
      if (deployed && (deployed === merged || await this.#includes(entry, deployed, merged, signal)) && await this.#isPublic(entry, signal)) {
        return this.#update(entry, { state: "done", ...(entry.run.url ? { link: { label: "글 보기", url: entry.run.url } } : {}) });
      }
      const failed = entry.run.manual ? null : await github.failedRun(merged).catch(() => null);
      if (failed) return this.#update(entry, { state: "failed", retry: ["resume"], message: "병합했지만 배포에 실패했습니다. GitHub에서 배포를 다시 실행하면 이어서 확인합니다.", link: { label: "실패한 배포 보기", url: failed } });
      const waited = Date.now() - started;
      if (waited > GIVE_UP) return this.#update(entry, { state: "failed", retry: ["resume"], message: "병합했지만 한 시간이 지나도 사이트에서 확인되지 않았습니다.", link: { label: "배포 상태 보기", url: actions } });
      if (waited > DEPLOY_SLOW && !entry.run.message) this.#update(entry, { state: "running", message: "배포가 평소보다 오래 걸립니다. 계속 확인하고 있습니다.", link: { label: "배포 상태 보기", url: actions } });
      await this.#pause(signal);
    }
  }

  /** Removes the branch Studio made and brings the local main branch up to date. */
  async #tidy(entry: Entry, signal: AbortSignal): Promise<void> {
    if (!entry.branch) return;
    const branch = entry.branch;
    // Before the main branch is brought up to date: that needs the same text here as there.
    await this.#clearDraft(entry);
    if (!await this.#deleteBranch(branch, entry.commit!)) this.#note(entry, `GitHub의 ${branch} 브랜치를 지우지 못했습니다.`);
    const reason = await this.#git.fetch(entry.mainBranch, signal)
      .then(() => this.#git.catchUp(entry.mainBranch, new Map(entry.blobs), (file) => this.#localBlob(file)))
      .catch((error: Error) => error.message);
    signal.throwIfAborted();
    if (reason) this.#note(entry, `이 컴퓨터의 ${entry.mainBranch}은 최신으로 맞추지 않았습니다. ${reason}`);
    delete entry.branch;
    this.#save();
  }

  /** False when the branch is still there, or when nobody can tell. */
  #deleteBranch(branch: string, commit: string): Promise<boolean> {
    return this.#git.deleteRemoteBranch(branch, commit).then(() => true, () =>
      this.#git.run(["ls-remote", "--heads", "origin", `refs/heads/${branch}`]).then((left) => left.trim() === "", () => false));
  }

  async #deployedCommit(signal: AbortSignal): Promise<string | null> {
    const response = await this.#get(this.#publish.deployMeta, signal);
    const meta = response?.ok ? await response.json().catch(() => null) as { sha?: unknown } | null : null;
    return typeof meta?.sha === "string" && /^[0-9a-f]{40}$/.test(meta.sha) ? meta.sha : null;
  }

  /** A later commit also contains this post. */
  async #includes(entry: Entry, deployed: string, merged: string, signal: AbortSignal): Promise<boolean> {
    await this.#git.fetch(entry.mainBranch, signal).catch(() => undefined);
    return this.#git.isAncestor(merged, deployed);
  }

  async #isPublic(entry: Entry, signal: AbortSignal): Promise<boolean> {
    return !entry.run.url || (await this.#get(entry.run.url, signal))?.ok === true;
  }

  /** The query keeps GitHub's cache from answering with an older version. */
  async #get(address: string, signal: AbortSignal): Promise<Response | null> {
    const url = new URL(address);
    url.searchParams.set("studio", String(Date.now()));
    return fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), cache: "no-store" }).catch(() => null);
  }

  // Bookkeeping

  get #file(): string {
    return path.join(this.#folder, "runs.json");
  }

  get #publish(): NonNullable<Project["publish"]> {
    return this.#project.publish!;
  }

  async #connect(): Promise<GitHub> {
    return this.#github ??= this.#makeGitHub(await this.#git.repository());
  }

  #entry(id: string): Entry {
    const entry = this.#stored.entries.find((candidate) => candidate.run.id === id);
    if (!entry) throw new StudioError(404, "publishing", "이 발행 기록이 없습니다.");
    return entry;
  }

  #start(entry: Entry, task: (signal: AbortSignal) => Promise<void>): void {
    const stop = new AbortController();
    const work = task(stop.signal).catch((error: Error) => {
      if (stop.signal.aborted) return;
      const early = ["check", "build"].includes(entry.run.step);
      this.#update(entry, { state: "failed", message: error.message, retry: [early ? "prepare" : "resume"] });
    }).finally(() => {
      if (this.#tasks.get(entry.run.id)?.stop === stop) this.#tasks.delete(entry.run.id);
    });
    this.#tasks.set(entry.run.id, { stop, work });
  }

  async #stop(id: string): Promise<void> {
    const task = this.#tasks.get(id);
    task?.stop.abort();
    await task?.work;
  }

  /** A lost connection only delays publishing. A refusal ends the step. */
  async #patiently<T>(entry: Entry, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    const { message } = entry.run;
    for (let failed = false; ; failed = true) {
      try {
        const value = await task();
        if (failed) this.#update(entry, { ...keep(entry.run), ...(message ? { message } : {}) });
        return value;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof GitHubError || ["login", "not-installed"].includes((error as StudioError).code)) throw error;
        if (!failed) this.#update(entry, { ...keep(entry.run), message: "GitHub에 연결하지 못해 다시 시도하고 있습니다." });
        await this.#pause(signal);
      }
    }
  }

  #pause(signal: AbortSignal): Promise<void> {
    return sleep(this.#poll, undefined, { signal });
  }

  #note(entry: Entry, text: string): void {
    if (!entry.run.notes.includes(text)) this.#update(entry, { ...keep(entry.run), notes: [...entry.run.notes, text] });
  }

  #notUpdated(entry: Entry): void {
    this.#update(entry, { step: "validate", state: "failed", message: "고친 내용을 아직 PR에 올리지 않았습니다.", retry: ["prepare"], ...(entry.run.pull ? { link: { label: "PR 보기", url: entry.run.pull.url } } : {}) });
  }

  /** What was said about the previous state does not carry over to the next one. */
  #update(entry: Entry, change: Partial<PublishRun> & { state: PublishRun["state"]; step?: PublishStep }): void {
    const { message: _message, log: _log, issues: _issues, link: _link, retry: _retry, ...run } = entry.run;
    entry.run = { ...run, ...change };
    this.#save();
  }

  #drop(entry: Entry): void {
    this.#stored.entries = this.#stored.entries.filter((candidate) => candidate !== entry);
    this.#agreed.delete(entry.run.id);
    this.#save();
  }

  #save(): void {
    const text = `${JSON.stringify(this.#stored, null, 2)}\n`;
    this.#writing = this.#writing.then(() => writeAtomic(this.#file, text)).catch((error: Error) => console.error("발행 기록을 저장하지 못했습니다:", error.message));
    if (!this.#closed) this.#onChange(this.runs);
  }

  #checkout(entry: Entry): string {
    return path.join(this.#folder, entry.run.id);
  }

  /**
   * The link to the blog's node_modules goes first and must be gone before the
   * rest: deleting through it would empty the real folder.
   */
  async #removeCheckout(entry: Entry): Promise<void> {
    const folder = this.#checkout(entry);
    const link = path.join(folder, "node_modules");
    try {
      if ((await lstat(link).catch(() => null))?.isSymbolicLink()) await unlink(link);
      if (await lstat(link).catch(() => null)) return;
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      await this.#git.forgetWorktrees();
    } catch (error) {
      console.error("임시 폴더를 지우지 못했습니다. 다음에 시작할 때 다시 지웁니다:", (error as Error).message);
    }
  }
}

function keep({ state, message, link, retry }: PublishRun): Pick<PublishRun, "state" | "message" | "link" | "retry"> {
  return { state, ...(message ? { message } : {}), ...(link ? { link } : {}), ...(retry ? { retry } : {}) };
}

function runId(post: string): string {
  const name = path.posix.basename(post, ".md").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "post";
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${name}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

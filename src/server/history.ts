import type { Blame, Commit, CommitList } from "../shared/types.ts";
import { StudioError } from "./errors.ts";
import { Git } from "./git.ts";
import type { PostStore } from "./posts.ts";
import { toEditorText } from "./text.ts";

/** `added`: the post did not exist before this commit. */
type Logged = Commit & { path: string; added: boolean };

const KEEP = 200;
const FIELD = "\x1f";
const RECORD = "\x1e";

/** What Git knows about a post. Only reads. */
export class PostHistory {
  readonly #git: Git;
  readonly #posts: PostStore;

  constructor(root: string, posts: PostStore) {
    this.#git = new Git(root);
    this.#posts = posts;
  }

  /** The commits that changed a post, newest first, also from before it was renamed. */
  async list(post: string): Promise<CommitList> {
    const [log, shallow] = await Promise.all([this.#log(post), this.#shallow()]);
    return { commits: log.map(({ id, author, date, subject }) => ({ id, author, date, subject })), shallow };
  }

  /** The post as a commit left it and as it was before that commit. */
  async read(post: string, id: string): Promise<{ source: string; before: string }> {
    const log = await this.#log(post);
    // Looking the commit up also keeps anything else from reaching Git as a revision.
    const index = log.findIndex((commit) => commit.id === id);
    if (index < 0) throw new StudioError(404, "bad-commit", "이 글의 커밋을 찾을 수 없습니다.");
    const text = async (commit: Logged | undefined) => (commit ? toEditorText(await this.#git.read(`${commit.id}:${commit.path}`)) : "");
    const [source, before] = await Promise.all([text(log[index]), text(log[index]!.added ? undefined : log[index + 1])]);
    return { source, before };
  }

  /** Who last changed each line of `source`, which may not be saved yet. `null` marks lines without a commit. */
  async blame(post: string, source: string): Promise<Blame> {
    const { file, bytes } = await this.#posts.encode(post, source);
    const [shallow, output] = await Promise.all([this.#shallow(), this.#run(["blame", "--porcelain", "--contents", "-", "--", file], bytes).catch((error: StudioError) => {
      // A post that was never committed, or a folder without Git, has nothing to tell.
      if (error.code === "git") return "";
      throw error;
    })]);
    const commits: Blame["commits"] = {};
    const lines: (string | null)[] = [];
    let id = "";
    for (const line of output.split("\n")) {
      const start = line.match(/^([0-9a-f]{40,64}) \d+ (\d+)/);
      if (start) {
        id = start[1]!;
        const known = !/^0+$/.test(id);
        lines[Number(start[2]) - 1] = known ? id : null;
        if (known) commits[id] ??= { id, author: "", date: "", subject: "" };
      } else if (commits[id]) {
        if (line.startsWith("author ")) commits[id]!.author = line.slice(7);
        if (line.startsWith("author-time ")) commits[id]!.date = new Date(Number(line.slice(12)) * 1000).toISOString();
        // Git also calls the very first commit of a complete history a boundary.
        if (shallow && line === "boundary") commits[id]!.cut = true;
        if (line.startsWith("summary ")) commits[id]!.subject = line.slice(8);
      }
    }
    return { commits, lines };
  }

  async #log(post: string): Promise<Logged[]> {
    const { file } = await this.#posts.locate(post);
    const format = `--format=${RECORD}%H${FIELD}%an${FIELD}%aI${FIELD}%s${FIELD}`;
    const output = await this.#run(["log", "--follow", `--max-count=${KEEP}`, "--name-status", "-z", format, "--", file]);
    const commits: Logged[] = [];
    for (const record of output.split(RECORD).slice(1)) {
      const [id = "", author = "", date = "", subject = "", files = ""] = record.split(FIELD);
      const names = files.split("\0").map((name) => name.trim()).filter(Boolean);
      // A rename lists the old and the new name. A deletion left nothing to read.
      const path = names.at(-1);
      if (path && names[0] !== "D") commits.push({ id, author, date, subject, path, added: /^[AC]/.test(names[0]!) });
      // Git also follows a new post into another one that looks like it. Its history is not this post's.
      if (names[0]?.startsWith("C")) break;
    }
    return commits;
  }

  async #shallow(): Promise<boolean> {
    return (await this.#git.run(["rev-parse", "--is-shallow-repository"]).catch(() => "")).trim() === "true";
  }

  #run(args: string[], input?: Uint8Array): Promise<string> {
    // Names like "[1].md" are not patterns, and messages are read as UTF-8 whatever the settings say.
    return this.#git.run(["-c", "i18n.logOutputEncoding=UTF-8", "-c", "log.showSignature=false", ...args], { env: { GIT_LITERAL_PATHSPECS: "1" }, ...(input ? { input } : {}) });
  }
}

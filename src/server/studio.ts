import { EventEmitter } from "node:events";
import path from "node:path";
import { type FSWatcher, watch } from "chokidar";
import type { NumberedEvent, ProjectInfo, StudioEvent, StudioState } from "../shared/types.ts";
import { CheckRunner } from "./checks.ts";
import { StudioError } from "./errors.ts";
import { Images } from "./images.ts";
import { Links } from "./links.ts";
import { PostStore, isPostName } from "./posts.ts";
import { Preview } from "./preview.ts";
import { dependenciesInstalled, describeCommands, loadProject, type Project } from "./project.ts";
import { Publisher, type PublishOptions } from "./publish.ts";
import { SettingsStore } from "./settings.ts";
import { SnapshotStore } from "./snapshots.ts";

type Workspace = {
  project: Project;
  posts: PostStore;
  snapshots: SnapshotStore;
  images: Images;
  links: Links;
  checks: CheckRunner;
  preview: Preview;
  publisher: Publisher;
  watcher: FSWatcher;
};

/** The one open blog and everything that runs for it. */
export class Studio {
  readonly #dataDir: string;
  readonly #settings: SettingsStore;
  readonly #publishing: PublishOptions;
  readonly #events = new EventEmitter<{ event: [NumberedEvent] }>().setMaxListeners(50);
  /** Starts at the clock so that it also grows when Studio is restarted. */
  #revision = Date.now();
  #project: Project | null = null;
  #workspace: Workspace | null = null;
  #opening: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, publishing: PublishOptions = {}) {
    this.#publishing = publishing;
    this.#dataDir = dataDir;
    this.#settings = new SettingsStore(dataDir);
  }

  subscribe(listener: (event: NumberedEvent) => void): () => void {
    this.#events.on("event", listener);
    return () => this.#events.off("event", listener);
  }

  /** Reads the folder's settings. Nothing in it runs until the person allows it. */
  open(folder: string): Promise<void> {
    return this.#exclusive(async () => {
      const project = await loadProject(folder);
      const settings = await this.#settings.read();
      await this.#closeWorkspace();
      this.#project = project;
      await this.#settings.update((value) => {
        value.lastProject = project.root;
      });
      if (settings.trusted[project.root] === project.fingerprint) await this.#start(project);
      this.#emit({ type: "project" });
    });
  }

  async openLast(): Promise<void> {
    const { lastProject } = await this.#settings.read();
    if (lastProject) await this.open(lastProject);
  }

  trust(fingerprint: string): Promise<void> {
    return this.#exclusive(async () => {
      const project = this.#project;
      if (!project) throw new StudioError(409, "no-project", "먼저 블로그 폴더를 열어 주세요.");
      // The person approved what was on screen, which may not be what is on disk now.
      const current = await loadProject(project.root);
      if (current.fingerprint !== fingerprint) {
        this.#project = current;
        throw new StudioError(409, "changed", "실행할 명령이 바뀌었습니다. 내용을 다시 확인해 주세요.");
      }
      await this.#settings.update((value) => {
        value.trusted[current.root] = current.fingerprint;
      });
      if (!this.#workspace) await this.#start(current);
      this.#emit({ type: "project" });
    });
  }

  async state(): Promise<StudioState> {
    const { lastProject } = await this.#settings.read();
    return {
      project: this.#project && this.#describe(this.#project),
      ...(lastProject ? { lastProject } : {}),
      preview: this.#workspace?.preview.status ?? { state: "stopped" },
      check: this.#workspace?.checks.status ?? { state: "idle", issues: [], urls: {} },
      publish: this.#workspace?.publisher.runs ?? [],
      revision: this.#revision
    };
  }

  /** The open and allowed blog, or an error the UI can explain. */
  get workspace(): Workspace {
    if (!this.#project) throw new StudioError(409, "no-project", "먼저 블로그 폴더를 열어 주세요.");
    if (!this.#workspace) throw new StudioError(403, "not-trusted", "이 폴더의 명령 실행을 먼저 허용해 주세요.");
    return this.#workspace;
  }

  close(): Promise<void> {
    return this.#exclusive(() => this.#closeWorkspace());
  }

  async #start(project: Project): Promise<void> {
    const snapshots = new SnapshotStore(this.#dataDir, project.root);
    const posts = new PostStore(project.contentDir, snapshots);
    const images = new Images(project, posts, this.#dataDir);
    const links = new Links(project, posts, this.#dataDir);
    const preview = new Preview(project, (status) => this.#emit({ type: "preview", preview: status }));
    const checks = new CheckRunner(project, (check) => {
      this.#emit({ type: "check", check });
      const { cause } = preview.status;
      if (cause && check.state === "done" && !check.issues.some((issue) => issue.file === cause.post && issue.rule === "frontmatter")) void preview.ensure();
    });
    const publisher = new Publisher(project, posts, this.#dataDir, (runs) => this.#emit({ type: "publish", runs }), { links, ...this.#publishing });
    const watcher = watch([project.contentDir, ...Object.values(project.files)], {
      ignoreInitial: true,
      ignored: (file) => file.endsWith(".studio-tmp")
    });
    watcher.on("all", (event, file) => {
      if (event === "addDir" || event === "unlinkDir") return;
      const post = path.relative(project.contentDir, file).split(path.sep).join("/");
      if (!post.startsWith("../") && isPostName(path.basename(file))) {
        void posts.hash(post).then((hash) => this.#emit({ type: "file", path: post, hash }));
      } else {
        this.#emit({ type: "library" });
      }
      checks.schedule();
    });
    watcher.on("error", (error) => console.error("파일 감시 오류:", (error as Error).message));
    await new Promise<void>((resolve) => watcher.once("ready", () => resolve()));
    this.#project = project;
    this.#workspace = { project, posts, snapshots, images, links, checks, preview, publisher, watcher };
    await publisher.start();
    checks.schedule(0);
    void preview.ensure();
  }

  async #closeWorkspace(): Promise<void> {
    const workspace = this.#workspace;
    this.#workspace = null;
    this.#project = null;
    if (!workspace) return;
    workspace.checks.close();
    workspace.preview.close();
    await workspace.publisher.close();
    await workspace.watcher.close();
  }

  #describe(project: Project): ProjectInfo {
    return {
      root: project.root,
      name: project.name,
      trusted: this.#workspace !== null,
      fingerprint: project.fingerprint,
      commands: describeCommands(project),
      dependenciesInstalled: dependenciesInstalled(project)
    };
  }

  #emit(event: StudioEvent): void {
    this.#events.emit("event", { ...event, revision: (this.#revision += 1) });
  }

  #exclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#opening.then(task, task);
    this.#opening = next.catch(() => undefined);
    return next;
  }
}

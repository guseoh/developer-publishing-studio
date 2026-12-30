export type Issue = {
  file: string;
  line: number;
  rule: string;
  severity: "block" | "warn";
  message: string;
  fix?: string;
};

export type PostSummary = {
  /** Relative to the blog's content folder, with "/" separators. */
  path: string;
  title: string;
  category: string;
  date: string;
  draft: boolean;
  publication?: "changed" | "sync" | "unknown";
  comparedAt?: number;
  tags: string[];
  series?: string;
  chapter?: number;
  /** Lines of front matter before the text. */
  infoLines: number;
};

export type Snippet = { name: string; prefix: string; body: string; description: string };
export type FieldKind = "text" | "date" | "number" | "boolean" | "list" | "map";
export type Field = { name: string; kind: FieldKind; required: boolean };
export type Series = { id: string; title: string; description: string };
export type Tag = { name: string; aliases: string[] };

/** What the blog offers while writing. Read again whenever one of its files changes. */
export type Library = {
  snippets: Snippet[];
  /** Front matter entries in the blog's own order. Empty until Astro has created the schema. */
  fields: Field[];
  series: Series[];
  tags: Tag[];
  /** Relative to the content folder. */
  images: string[];
  warnings: string[];
};

export type ImageInfo = {
  /** Relative to the content folder. */
  path: string;
  size: number;
  uses: { post: string; line: number }[];
};
export type TrashedImage = { id: string; path: string; size: number; deletedAt: string };
export type ImageList = { images: ImageInfo[]; trash: TrashedImage[] };
export type RenamePlan = { from: string; to: string; posts: { path: string; before: string; after: string; hash: string }[] };

/** broken: the page is gone. unsure: no clear answer, which is often only the site refusing programs. */
export type LinkResult = { state: "ok" | "broken" | "unsure"; message: string; checkedAt: string };
export type ExternalLink = {
  url: string;
  uses: { post: string; line: number }[];
  result?: LinkResult;
  /** Why this address is accepted although it does not answer. */
  exception?: string;
};

export type PostDocument = {
  path: string;
  /** Always "\n" line endings and no BOM. The server restores the original bytes. */
  source: string;
  /** SHA-256 of the file's bytes on disk. */
  hash: string;
};

export type ProjectInfo = {
  root: string;
  name: string;
  trusted: boolean;
  /** Changes whenever the commands Studio would run change. */
  fingerprint: string;
  commands: string[];
  dependenciesInstalled: boolean;
};

export type CheckStatus = {
  state: "idle" | "running" | "done" | "failed";
  /** Paths are relative to the content folder. Files outside it keep their repository path. */
  issues: Issue[];
  urls: Record<string, string>;
  message?: string;
};

export type StudioState = {
  project: ProjectInfo | null;
  lastProject?: string;
  check: CheckStatus;
  publish: PublishRun[];
  /** Number of the last event this state includes. */
  revision: number;
};

export type Snapshot = { id: string; savedAt: string; size: number };

export type Commit = { id: string; author: string; date: string; subject: string };
/** `shallow`: only recent commits were downloaded, so the oldest one here stands for everything before it. */
export type CommitList = { commits: Commit[]; shallow: boolean };
/** The commit that last changed each line. `null` marks a line that is not committed. */
export type Blame = { commits: Record<string, Commit & { /** The history was cut off here, so the real commit may be older. */ cut?: true }>; lines: (string | null)[] };

/** Events are numbered, because a state can arrive after an event that is newer than it. */
export type NumberedEvent = StudioEvent & { revision: number };

export type StudioEvent =
  | { type: "file"; path: string; hash: string | null; /** Studio wrote it, not another program. */ own: boolean }
  | { type: "check"; check: CheckStatus }
  | { type: "publish"; runs: PublishRun[] }
  | { type: "library" }
  | { type: "project" };

export type PublishStep = "check" | "build" | "push" | "pull" | "validate" | "merge" | "deploy";

export type PublishRun = {
  id: string;
  post: string;
  title: string;
  step: PublishStep;
  /**
   * review: checked, and nothing leaves this computer until the person agrees.
   * confirm: ready to merge, but Studio was restarted since the person agreed.
   * waiting: the person has to do this step on GitHub; Studio watches for it.
   */
  state: "running" | "review" | "confirm" | "waiting" | "failed" | "done";
  message?: string;
  log?: string;
  issues?: Issue[];
  link?: { label: string; url: string };
  files: { path: string; change: "added" | "modified" | "deleted"; reason?: string }[];
  commitMessage: string;
  /** The branch is on GitHub and not merged, so it stays there unless Studio removes it. */
  pushed?: true;
  /** Why the pull request has to be made by hand. */
  manual?: string;
  pull?: { number: number; url: string };
  /** What helps after a failure: checking the files again, or repeating the step. */
  retry?: ("prepare" | "resume")[];
  /** The post's public address. */
  url?: string;
  /** An ephemeral local build of this exact tree, not a public deployment. */
  preview?: { id: string; url: string; tree: string; expiresAt: number };
  notes: string[];
};

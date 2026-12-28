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
  tags: string[];
  series?: string;
  chapter?: number;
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

export type PreviewStatus = {
  state: "stopped" | "starting" | "running" | "failed";
  url?: string;
  /** True when Studio started the server and will stop it. */
  owned?: boolean;
  message?: string;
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
  preview: PreviewStatus;
  check: CheckStatus;
};

export type Snapshot = { id: string; savedAt: string; size: number };

export type StudioEvent =
  | { type: "file"; path: string; hash: string | null }
  | { type: "check"; check: CheckStatus }
  | { type: "preview"; preview: PreviewStatus }
  | { type: "library" }
  | { type: "project" };

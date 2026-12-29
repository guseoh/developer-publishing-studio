import type { Blame, CheckStatus, CommitList, ExternalLink, ImageList, Library, PostDocument, PostSummary, PublishRun, RenamePlan, Series, Snapshot, NumberedEvent, StudioState } from "../shared/types.ts";
import { ConflictError } from "./document-session.ts";

export class ApiError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      ...(body === undefined ? {}
        : body instanceof Blob ? { headers: { "Content-Type": "application/octet-stream" }, body }
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    });
  } catch {
    throw new ApiError("offline", "Studio와 연결이 끊겼습니다. 터미널에서 Studio가 실행 중인지 확인해 주세요.");
  }
  const data = await response.json().catch(() => ({})) as { code?: string; message?: string; disk?: PostDocument | null };
  if (response.ok) return data as T;
  if (data.code === "conflict") throw new ConflictError(data.disk ?? null);
  if (data.code === "missing") throw new ConflictError(null);
  throw new ApiError(data.code ?? "error", data.message ?? `요청에 실패했습니다(${response.status}).`);
}

const encode = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export const imageUrl = (image: string) => `/api/images/${encode(image)}`;

export type GitStatus = {
  branch: string; version: string; prefix: string; header: string;
  files: { path: string; state: string; conflict: boolean }[];
  branches?: string[]; log?: string; diff?: string;
};

export const api = {
  lines: (value: string, version: string) => request<{ log: string }>("POST", "/api/git", { action: "lines", value, version }),
  base: (value: string) => request<{ branch: string; source: string }>("POST", "/api/git", { action: "base", value, version: "" }),
  git: (action: string, value = "", version = "") => request<GitStatus>("POST", "/api/git", { action, value, version }),
  state: () => request<StudioState>("GET", "/api/state"),
  open: (path: string) => request<StudioState>("POST", "/api/project", { path }),
  trust: (fingerprint: string) => request<StudioState>("POST", "/api/project/trust", { fingerprint }),
  library: () => request<Library>("GET", "/api/library"),
  create: (path: string, title: string, category: string) => request<{ path: string }>("POST", "/api/posts", { path, title, category }),
  addSeries: (series: Series) => request<Series>("POST", "/api/series", series),
  addImage: (post: string, name: string, file: File) => request<{ name: string }>("POST", `/api/images/${encode(post)}?name=${encodeURIComponent(name)}`, file),
  images: () => request<ImageList>("GET", "/api/images"),
  imageUrl,
  planRename: (image: string, name: string) => request<RenamePlan>("POST", "/api/images-rename/plan", { image, name }),
  renameImage: (image: string, name: string, hashes: Record<string, string>) => request<{ to: string }>("POST", "/api/images-rename", { image, name, hashes }),
  discardImages: (images: string[]) => request<ImageList>("POST", "/api/trash", { images }),
  restoreImage: (id: string) => request<ImageList>("POST", `/api/trash/${encodeURIComponent(id)}/restore`),
  /** An empty post means the whole blog. */
  links: (post: string) => request<ExternalLink[]>("GET", `/api/links?post=${encodeURIComponent(post)}`),
  checkLinks: (post: string, again: boolean) => request<ExternalLink[]>("POST", "/api/links/check", { post, again }),
  exceptLink: (url: string, reason: string) => request<unknown>("POST", "/api/links/exception", { url, reason }),
  posts: () => request<PostSummary[]>("GET", "/api/posts"),
  read: (path: string) => request<PostDocument>("GET", `/api/posts/${encode(path)}`),
  save: (path: string, source: string, baseHash: string | null) => request<PostDocument>("PUT", `/api/posts/${encode(path)}`, { source, baseHash }),
  snapshots: (path: string) => request<Snapshot[]>("GET", `/api/snapshots/${encode(path)}`),
  snapshot: (path: string, id: string) => request<{ source: string }>("GET", `/api/snapshot/${encodeURIComponent(id)}/${encode(path)}`),
  keep: (path: string, source: string) => request<unknown>("POST", `/api/snapshots/${encode(path)}`, { source }),
  commits: (path: string) => request<CommitList>("GET", `/api/commits/${encode(path)}`),
  commit: (path: string, id: string) => request<{ source: string; before: string }>("GET", `/api/commit/${id}/${encode(path)}`),
  blame: (path: string, source: string) => request<Blame>("POST", `/api/blame/${encode(path)}`, { source }),
  format: (source: string) => request<{ source: string }>("POST", "/api/format", { source }),
  check: () => request<CheckStatus>("POST", "/api/check"),
  render: (path: string, source: string) => request<{ html: string }>("POST", `/api/render/${encode(path)}`, { source }),
  publish: (post: string) => request<PublishRun>("POST", "/api/publish", { post }),
  approvePublish: (id: string, message: string, previewId: string) => request<PublishRun>("POST", `/api/publish/${id}/approve`, { message, previewId }),
  resumePublish: (id: string) => request<PublishRun>("POST", `/api/publish/${id}/resume`),
  cancelPublish: (id: string, closePull = false) => request<unknown>("POST", `/api/publish/${id}/cancel`, { closePull }),
  publishComparison: (id: string) => request<{ before: string; after: string }>("GET", `/api/publish/${id}/comparison`)
};

/** Reconnects by itself. `onOpen` runs each time, because events may have been missed. */
export function listen(onEvent: (event: NumberedEvent) => void, onOpen: () => void, onLost: () => void): () => void {
  const source = new EventSource("/api/events");
  source.onopen = onOpen;
  source.onerror = onLost;
  source.onmessage = (message: MessageEvent<string>) => onEvent(JSON.parse(message.data) as NumberedEvent);
  return () => source.close();
}

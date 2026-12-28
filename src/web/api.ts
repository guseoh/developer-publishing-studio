import type { CheckStatus, Library, PostDocument, PostSummary, PreviewStatus, PublishRun, Series, Snapshot, NumberedEvent, StudioState } from "../shared/types.ts";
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

export const api = {
  state: () => request<StudioState>("GET", "/api/state"),
  open: (path: string) => request<StudioState>("POST", "/api/project", { path }),
  trust: (fingerprint: string) => request<StudioState>("POST", "/api/project/trust", { fingerprint }),
  library: () => request<Library>("GET", "/api/library"),
  create: (path: string, title: string, category: string) => request<{ path: string }>("POST", "/api/posts", { path, title, category }),
  addSeries: (series: Series) => request<Series>("POST", "/api/series", series),
  addImage: (post: string, name: string, file: File) => request<{ name: string }>("POST", `/api/images/${encode(post)}?name=${encodeURIComponent(name)}`, file),
  posts: () => request<PostSummary[]>("GET", "/api/posts"),
  read: (path: string) => request<PostDocument>("GET", `/api/posts/${encode(path)}`),
  save: (path: string, source: string, baseHash: string | null) => request<PostDocument>("PUT", `/api/posts/${encode(path)}`, { source, baseHash }),
  snapshots: (path: string) => request<Snapshot[]>("GET", `/api/snapshots/${encode(path)}`),
  snapshot: (path: string, id: string) => request<{ source: string }>("GET", `/api/snapshot/${encodeURIComponent(id)}/${encode(path)}`),
  keep: (path: string, source: string) => request<unknown>("POST", `/api/snapshots/${encode(path)}`, { source }),
  format: (source: string) => request<{ source: string }>("POST", "/api/format", { source }),
  check: () => request<CheckStatus>("POST", "/api/check"),
  previewReady: (path: string) => request<{ ready: boolean }>("GET", `/api/preview/${encode(path)}`),
  preview: () => request<PreviewStatus>("POST", "/api/preview"),
  publish: (post: string) => request<PublishRun>("POST", "/api/publish", { post }),
  approvePublish: (id: string, message: string) => request<PublishRun>("POST", `/api/publish/${id}/approve`, { message }),
  resumePublish: (id: string) => request<PublishRun>("POST", `/api/publish/${id}/resume`),
  cancelPublish: (id: string) => request<unknown>("POST", `/api/publish/${id}/cancel`),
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

import { sourceControl } from "./source-control.ts";
import { randomBytes, timingSafeEqual } from "node:crypto";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { StudioError } from "./errors.ts";
import { saveImage } from "./images.ts";
import { addSeries, createPost, readLibrary } from "./library.ts";
import { runCommand } from "./project.ts";
import type { Studio } from "./studio.ts";

const MAX_IMAGE = 25 * 1024 * 1024;

type Options = { studio: Studio; port: number; webDir: string; token?: string };

const text = (maxLength: number) => ({ type: "string", maxLength });
const body = (properties: Record<string, unknown>) => ({
  body: { type: "object", required: Object.keys(properties), additionalProperties: false, properties }
});

export function createApp({ studio, port, webDir, token = randomBytes(24).toString("base64url") }: Options): { app: FastifyInstance; token: string } {
  const app = Fastify({ bodyLimit: 5 * 1024 * 1024, forceCloseConnections: true });
  const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  const cookieName = `studio_${port}`;

  app.addHook("onRequest", async (request, reply) => {
    // Other websites can reach a local port. Host stops DNS rebinding; Origin and
    // the cookie stop cross-site requests, including ones from other local servers.
    const { host, origin } = request.headers;
    if (!origins.includes(`http://${host}`)) throw new StudioError(403, "host", "허용되지 않은 주소입니다.");
    if (origin !== undefined && !origins.includes(origin)) throw new StudioError(403, "origin", "다른 사이트에서 보낸 요청입니다.");

    reply.headers({
      "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin"
    });

    const url = new URL(request.url, origins[0]);
    if (url.pathname === "/" && matches(url.searchParams.get("token") ?? "", token)) {
      // Moves the token out of the address bar and the browser history.
      return reply.header("Set-Cookie", `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/`).redirect("/");
    }
    if (!url.pathname.startsWith("/api/")) return;
    reply.header("Cache-Control", "no-store");
    if (!matches(readCookie(request, cookieName), token)) {
      throw new StudioError(401, "token", "Studio를 실행한 터미널에 나온 주소로 다시 열어 주세요.");
    }
    if (request.method !== "GET" && origin === undefined) throw new StudioError(403, "origin", "출처를 확인할 수 없는 요청입니다.");
  });

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, _request, reply) => {
    if (error instanceof StudioError) {
      return reply.status(error.status).send({ code: error.code, message: error.message, ...error.detail });
    }
    const status = error.statusCode ?? 500;
    if (status === 413) return reply.status(413).send({ code: "too-large", message: `파일이 너무 큽니다. 이미지는 ${MAX_IMAGE / 1024 / 1024}MB까지 넣을 수 있습니다.` });
    if (status >= 500) console.error(error);
    return reply.status(status).send({ code: "error", message: status >= 500 ? `처리하지 못했습니다: ${error.message}` : "요청 형식이 올바르지 않습니다." });
  });

  app.get("/api/state", () => studio.state());

  app.post<{ Body: { path: string } }>("/api/project", { schema: body({ path: text(4096) }) }, async (request) => {
    await studio.open(request.body.path.trim().replace(/^"(.*)"$/, "$1"));
    return studio.state();
  });

  app.post<{ Body: { fingerprint: string } }>("/api/project/trust", { schema: body({ fingerprint: text(128) }) }, async (request) => {
    await studio.trust(request.body.fingerprint);
    return studio.state();
  });

  let gitBusy = false;
  app.post<{ Body: { action: string; value: string; version: string } }>("/api/git", {
    schema: body({ action: text(20), value: text(4096), version: text(64) })
  }, async (request) => {
    const workspace = studio.workspace;
    const write = !["status", "index", "diff", "base", "lines"].includes(request.body.action);
    if (gitBusy || (write && workspace.publisher.runs.some(run => !["failed", "done"].includes(run.state)))) {
      throw new StudioError(409, "git", "진행 중인 Git 작업이나 발행 검토를 먼저 마쳐 주세요.");
    }
    if (!write) return sourceControl(workspace.project, request.body);
    gitBusy = true;
    try { return await sourceControl(workspace.project, request.body); }
    finally { gitBusy = false; }
  });

  app.get("/api/library", () => readLibrary(studio.workspace.project));

  app.get("/api/posts", () => studio.workspace.publisher.listPosts());

  app.post<{ Body: { path: string; title: string; category: string } }>("/api/posts", {
    schema: body({ path: text(300), title: text(300), category: text(100) })
  }, (request) => createPost(studio.workspace.project, request.body));

  app.post<{ Body: { id: string; title: string; description: string } }>("/api/series", {
    schema: body({ id: text(100), title: text(200), description: text(500) })
  }, (request) => addSeries(studio.workspace.project, request.body));

  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_IMAGE }, (_request, bytes, done) => done(null, bytes));
  app.post<{ Params: { "*": string }; Querystring: { name: string }; Body: Buffer }>("/api/images/*", {
    bodyLimit: MAX_IMAGE,
    schema: { querystring: { type: "object", required: ["name"], properties: { name: text(200) } } }
  }, async (request) => {
    if (!Buffer.isBuffer(request.body)) throw new StudioError(415, "image", "이미지 파일만 넣을 수 있습니다.");
    return saveImage(await studio.workspace.posts.directory(request.params["*"]), request.query.name, request.body);
  });

  app.get<{ Params: { "*": string } }>("/api/images/*", async (request, reply) => {
    const { bytes, type } = await studio.workspace.images.read(request.params["*"]);
    return reply.type(type).send(bytes);
  });

  app.get("/api/images", () => studio.workspace.images.list());

  app.post<{ Body: { image: string; name: string } }>("/api/images-rename/plan", { schema: body({ image: text(1000), name: text(200) }) },
    (request) => studio.workspace.images.plan(request.body.image, request.body.name));

  app.post<{ Body: { image: string; name: string; hashes: Record<string, string> } }>("/api/images-rename", {
    schema: body({ image: text(1000), name: text(200), hashes: { type: "object", additionalProperties: text(64) } })
  }, (request) => studio.workspace.images.rename(request.body.image, request.body.name, request.body.hashes));

  app.post<{ Body: { images: string[] } }>("/api/trash", { schema: body({ images: { type: "array", items: text(1000), maxItems: 1000 } }) }, async (request) => {
    await studio.workspace.images.discard(request.body.images);
    return studio.workspace.images.list();
  });

  app.post<{ Params: { id: string } }>("/api/trash/:id/restore", async (request) => {
    await studio.workspace.images.restore(request.params.id);
    return studio.workspace.images.list();
  });

  app.get<{ Querystring: { post?: string } }>("/api/links", { schema: { querystring: { type: "object", properties: { post: text(300) } } } },
    (request) => studio.workspace.links.list(request.query.post || undefined));

  app.post<{ Body: { post: string; again: boolean } }>("/api/links/check", { schema: body({ post: text(300), again: { type: "boolean" } }) },
    (request) => studio.workspace.links.check(request.body.post || undefined, { again: request.body.again }));

  app.post<{ Body: { url: string; reason: string } }>("/api/links/exception", { schema: body({ url: text(2000), reason: text(300) }) }, async (request) => {
    await studio.workspace.links.except(request.body.url, request.body.reason);
    return { ok: true };
  });

  app.get<{ Params: { "*": string } }>("/api/posts/*", (request) => studio.workspace.posts.read(request.params["*"]));

  app.put<{ Params: { "*": string }; Body: { source: string; baseHash: string | null } }>("/api/posts/*", {
    schema: body({ source: { type: "string" }, baseHash: { type: ["string", "null"] } })
  }, (request) => studio.workspace.posts.save(request.params["*"], request.body.source, request.body.baseHash));

  app.get<{ Params: { "*": string } }>("/api/snapshots/*", (request) => studio.workspace.snapshots.list(request.params["*"]));

  app.post<{ Params: { "*": string }; Body: { source: string } }>("/api/snapshots/*", { schema: body({ source: { type: "string" } }) }, async (request) => {
    await studio.workspace.snapshots.add(request.params["*"], Buffer.from(request.body.source, "utf8"), true);
    return { ok: true };
  });

  app.get<{ Params: { id: string; "*": string } }>("/api/snapshot/:id/*", async (request) => ({
    source: await studio.workspace.snapshots.read(request.params["*"], request.params.id)
  }));

  app.get<{ Params: { "*": string } }>("/api/commits/*", (request) => studio.workspace.history.list(request.params["*"]));

  app.get<{ Params: { id: string; "*": string } }>("/api/commit/:id/*", (request) => studio.workspace.history.read(request.params["*"], request.params.id));

  app.post<{ Params: { "*": string }; Body: { source: string } }>("/api/blame/*", { schema: body({ source: { type: "string" } }) },
    (request) => studio.workspace.history.blame(request.params["*"], request.body.source));

  app.post<{ Body: { source: string } }>("/api/format", { schema: body({ source: { type: "string" } }) }, async (request) => {
    const result = await runCommand(studio.workspace.project, "format", [], request.body.source);
    if (result.code !== 0) throw new StudioError(502, "command", `포맷을 실행하지 못했습니다. ${result.stderr.trim().slice(-400)}`);
    return { source: result.stdout.replace(/\r\n?/g, "\n") };
  });

  app.post("/api/check", async () => {
    await studio.workspace.checks.run();
    return studio.workspace.checks.status;
  });

  app.post<{ Body: { post: string } }>("/api/publish", { schema: body({ post: text(300) }) }, (request) => {
    if (gitBusy) throw new StudioError(409, "git", "Git 작업이 끝나면 다시 시도하세요.");
    return studio.workspace.publisher.prepare(request.body.post);
  });

  app.post<{ Params: { id: string }; Body: { message: string; previewId: string } }>("/api/publish/:id/approve", { schema: body({ message: text(2000), previewId: text(128) }) },
    (request) => studio.workspace.publisher.approve(request.params.id, request.body.message, request.body.previewId));

  app.post<{ Params: { id: string } }>("/api/publish/:id/resume", async (request) => studio.workspace.publisher.resume(request.params.id));

  app.post<{ Params: { id: string }; Body: { closePull: boolean } }>("/api/publish/:id/cancel", { schema: body({ closePull: { type: "boolean" } }) }, async (request) => {
    await studio.workspace.publisher.cancel(request.params.id, request.body);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/publish/:id/comparison", (request) => studio.workspace.publisher.comparison(request.params.id));

  app.post<{ Params: { "*": string }; Body: { source: string } }>("/api/render/*", { schema: body({ source: { type: "string" } }) }, async (request) => {
    const post = request.params["*"];
    await studio.workspace.posts.directory(post);
    return { html: await studio.workspace.renderer.render(post, request.body.source) };
  });

  app.get("/api/events", (request, reply) => {
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Content-Type-Options": "nosniff" });
    stream.write("retry: 1000\n\n");
    const unsubscribe = studio.subscribe((event) => stream.write(`data: ${JSON.stringify(event)}\n\n`));
    const ping = setInterval(() => stream.write(": ping\n\n"), 20_000);
    request.raw.on("close", () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  app.register(fastifyStatic, { root: webDir });
  return { app, token };
}

function matches(value: string, expected: string): boolean {
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readCookie(request: FastifyRequest, name: string): string {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return "";
}

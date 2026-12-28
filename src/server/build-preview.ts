import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { isInside } from "./project.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf"
};
const POLICY = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'", "worker-src 'self' blob:",
  "media-src 'self' data: blob:", "object-src 'none'", "frame-src 'none'", "frame-ancestors 'none'",
  "base-uri 'none'", "form-action 'none'"
].join("; ");

export type BuildPreview = { url: string; close: () => Promise<void> };

/** Resolve only a regular, allowlisted static file under a verified dist root. */
async function staticFile(root: string, raw: string): Promise<{ file: string; type: string; size: number } | null> {
  try {
    const pathname = decodeURIComponent(raw.split("?")[0]!);
    if (!pathname.startsWith("/") || pathname.startsWith("//") || /[\\:%\u0000-\u001f\u007f]/.test(pathname)
      || pathname.split("/").some((part) => part.startsWith("."))) return null;
    let candidate = path.resolve(root, "." + pathname);
    if (candidate !== root && !isInside(root, candidate)) return null;
    if ((await stat(candidate)).isDirectory()) candidate = path.join(candidate, "index.html");
    const file = await realpath(candidate);
    if (!isInside(root, file)) return null;
    const type = TYPES[path.extname(file).toLowerCase()];
    const info = await stat(file);
    return type && info.isFile() ? { file, type, size: info.size } : null;
  } catch {
    return null;
  }
}

function matches(value: string, expected: string): boolean {
  const a = Buffer.from(value), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A new isolated origin per review. No Studio API, no arbitrary file access, no external subresources. */
export async function openBuildPreview(dist: string, articlePath: string): Promise<BuildPreview> {
  const root = await realpath(dist);
  if (!(await stat(root)).isDirectory() || !(await staticFile(root, articlePath))?.type.startsWith("text/html")) {
    throw new Error("빌드 결과에서 발행할 글의 페이지를 찾을 수 없습니다.");
  }
  const secret = randomBytes(32).toString("base64url");
  const launch = "/__studio_preview/" + secret;
  let origin = "", host = "", cookie = "";
  let closed = false;
  const server = createServer((request, response) => {
    void serve(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  server.on("error", () => undefined);
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 2_000;

  async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader("Content-Security-Policy", POLICY);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader("X-Frame-Options", "DENY");
    const refuse = (status: number) => { response.writeHead(status); response.end(); };
    if (closed || request.headers.host !== host || (request.headers.origin && request.headers.origin !== origin)) return refuse(403);
    if (request.method !== "GET" && request.method !== "HEAD") return refuse(405);
    const raw = request.url ?? "";
    // An unguessable launch URL is the only bootstrap. A same-origin navigation removes
    // the capability from the address bar before serving the actual page.
    if (request.method === "GET" && matches(raw, launch)) {
      if (request.headers["sec-fetch-mode"] && request.headers["sec-fetch-mode"] !== "navigate") return refuse(403);
      if (request.headers["sec-fetch-dest"] && request.headers["sec-fetch-dest"] !== "document") return refuse(403);
      response.setHeader("Set-Cookie", `${cookie}=${secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800`);
      response.setHeader("Content-Type", TYPES[".html"]!);
      const target = JSON.stringify(articlePath).replace(/</g, "\\u003c");
      response.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>발행 미리보기</title><script>location.replace(${target})</script><body>발행 미리보기를 여는 중입니다.</body></html>`);
      return;
    }
    const site = request.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") return refuse(403);
    const token = (request.headers.cookie ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(cookie + "="))?.slice(cookie.length + 1) ?? "";
    if (!matches(token, secret)) return refuse(401);
    const asset = await staticFile(root, raw);
    if (!asset) return refuse(404);
    response.setHeader("Content-Type", asset.type);
    response.setHeader("Content-Length", asset.size);
    if (request.method === "HEAD") { response.end(); return; }
    await pipeline(createReadStream(asset.file), response).catch(() => response.destroy());
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("미리보기 주소를 열지 못했습니다.");
    host = `127.0.0.1:${address.port}`;
    origin = "http://" + host;
    cookie = "studio_preview_" + address.port;
  } catch (error) {
    server.close();
    throw error;
  }
  let stopping: Promise<void> | undefined;
  return {
    url: origin + launch,
    close: () => stopping ??= new Promise<void>((resolve) => {
      closed = true;
      server.close(() => resolve());
      server.closeAllConnections();
    })
  };
}

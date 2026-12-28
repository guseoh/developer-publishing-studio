import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createApp } from "./app.ts";
import { dataDirectory } from "./files.ts";
import { InstanceFile } from "./instance.ts";
import { Studio } from "./studio.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const webDir = path.join(root, "dist", "web");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string" },
    "no-open": { type: "boolean", default: false },
    /** Started by the Windows app, which closes the input when its window closes. */
    app: { type: "boolean", default: false }
  }
});

const instance = new InstanceFile(dataDirectory());
const running = values.port ? null : await instance.running(positionals[0]);
if (running) {
  console.log(`이미 실행 중인 Studio를 엽니다.\n  ${running}`);
  if (!values["no-open"]) openBrowser(running);
  process.exit(0);
}

await buildWebIfNeeded();

const studio = new Studio(dataDirectory(), process.env.STUDIO_POLL_MS ? { poll: Number(process.env.STUDIO_POLL_MS) } : {});
const { app, address } = await listen();
await instance.write(address);

let closing = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, stop);
}
if (values.app) process.stdin.on("end", stop).resume();

function stop(): void {
  if (closing) process.exit(1);
  closing = true;
  void Promise.allSettled([instance.remove(), studio.close(), app.close()]).then(() => process.exit(0));
}

// The blog is opened only after the port is ours: opening it starts a dev server,
// which would be left behind if Studio failed to start.
try {
  if (positionals[0]) await studio.open(positionals[0]);
  else await studio.openLast();
} catch (error) {
  // The UI asks for the folder again, so a moved blog does not stop Studio.
  console.error((error as Error).message);
}

console.log(`\nDeveloper Publishing Studio\n  ${address}\n\n끝내려면 Ctrl+C를 누르세요.`);
if (!values["no-open"]) openBrowser(address);

/** Rebuilds the screen after an update, so `npm start` is the only command to know. */
async function buildWebIfNeeded(): Promise<void> {
  const built = await stat(path.join(webDir, "index.html")).then((entry) => entry.mtimeMs, () => 0);
  const inputs = [path.join(root, "package-lock.json"), path.join(root, "vite.config.ts")];
  for (const folder of ["src/web", "src/shared"]) {
    for (const entry of await readdir(path.join(root, folder), { recursive: true })) inputs.push(path.join(root, folder, entry));
  }
  const newest = Math.max(...await Promise.all(inputs.map((file) => stat(file).then((entry) => entry.mtimeMs, () => 0))));
  if (built >= newest) return;
  console.log("화면을 준비하고 있습니다…");
  const { build } = await import("vite");
  await build({ root: path.join(root, "src", "web"), configFile: path.join(root, "vite.config.ts"), logLevel: "warn" });
  if (!existsSync(path.join(webDir, "index.html"))) throw new Error("화면을 만들지 못했습니다.");
}

async function listen() {
  const first = values.port ? Number(values.port) : 4400;
  const last = values.port ? first : first + 50;
  for (let port = first; ; port += 1) {
    const { app, token } = createApp({ studio, port, webDir });
    try {
      await app.listen({ host: "127.0.0.1", port });
      return { app, address: `http://127.0.0.1:${port}/?token=${token}` };
    } catch (error) {
      await app.close();
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
      if (port >= last) throw new Error(`${port}번 포트를 다른 프로그램이 쓰고 있습니다. --port로 다른 번호를 지정해 주세요.`);
    }
  }
}

function openBrowser(url: string): void {
  const [command, ...args] = process.platform === "win32"
    ? ["rundll32", "url.dll,FileProtocolHandler", url]
    : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  // The address is printed above, so failing to open a browser is not an error.
  spawn(command as string, args, { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
}

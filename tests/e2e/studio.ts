import { AxeBuilder } from "@axe-core/playwright";
import { type ChildProcess, spawn } from "node:child_process";
import { test as base, expect, type Page } from "@playwright/test";
import path from "node:path";
import { createBlog, type Fixture, post, until } from "../fixtures/blog.ts";
import { createRemote, type Remote } from "../fixtures/github.ts";

export { expect, post };

/** Opens the entries of the post's front matter. */
export const openInfo = (page: Page) => page.getByRole("button", { name: /^글 정보/, expanded: false }).click();

/** Chooses a command from the menu of the open post. */
export async function more(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "더 보기" }).click();
  await page.getByRole("menuitem", { name }).click();
}

type Running = { url: string; stop: () => Promise<void> };

async function startStudio(blog: Fixture, args: string[], env: NodeJS.ProcessEnv = {}): Promise<Running> {
  const child: ChildProcess = spawn(process.execPath, ["src/server/main.ts", "--no-open", ...args], {
    env: { ...process.env, STUDIO_DATA_DIR: blog.data, ...env }, stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => (output += chunk));
  child.stderr?.on("data", (chunk: Buffer) => (output += chunk));
  const url = await until(() => output.match(/http:\/\/\S+token=\S+/)?.[0], "Studio가 시작되지 않았습니다.", 15_000).catch((error: Error) => {
    child.kill("SIGKILL");
    throw new Error(`${error.message}\n${output}`);
  });
  let stopped = false;
  return {
    url,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Studio가 도중에 종료됐습니다(${child.exitCode ?? child.signalCode}).\n${output}`);
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await exited;
    }
  };
}

type Desk = {
  page: Page;
  blog: Fixture;
  studio: Running;
  open: (title: string) => Promise<void>;
  type: (text: string) => Promise<void>;
};

const posts = {
  "jpa/one.md": post("하나"),
  "jpa/crlf.md": post("윈도우 글").replaceAll("\n", "\r\n"),
  "security/two.md": post("둘", "두 번째 본문", "draft: true\n")
};

export const test = base.extend<{ onGitHub: boolean; remote: Remote | null; blog: Fixture; bare: Running; desk: Desk }>({
  /** Set with `test.use` when the test publishes. */
  onGitHub: [false, { option: true }],
  remote: async ({ onGitHub }, use) => {
    const remote = onGitHub ? await createRemote(posts) : null;
    await use(remote);
    await remote?.remove();
  },
  blog: async ({ remote }, use) => {
    if (remote) return use(remote.blog);
    const blog = await createBlog(posts);
    await use(blog);
    await blog.remove();
  },
  /** Studio before any blog was opened. */
  bare: async ({ blog }, use) => {
    const studio = await startStudio(blog, []);
    await use(studio);
    await studio.stop();
  },
  desk: async ({ page, blog, remote }, use) => {
    const env = remote ? { PATH: `${remote.bin}${path.delimiter}${process.env.PATH}`, STUDIO_POLL_MS: "100" } : {};
    const studio = await startStudio(blog, [blog.root], env);
    await page.goto(studio.url);
    await page.getByRole("button", { name: "허용하고 열기" }).click();
    // A test may reload at once, which would cancel the request behind the button.
    await expect(page.getByRole("navigation", { name: "글 목록" })).toBeVisible();
    await use({
      page, blog, studio,
      open: async (title) => {
        await page.getByRole("navigation", { name: "글 목록" }).getByRole("button", { name: title }).click();
        await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      },
      type: async (text) => {
        await page.getByRole("textbox", { name: "Markdown 원문" }).click();
        await page.keyboard.press("Control+End");
        await page.keyboard.type(text);
      }
    });
    await studio.stop();
  }
});

/** What axe finds wrong on the page. */
export const violations = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.map((entry) => `${entry.id}: ${entry.nodes[0]?.html}`);

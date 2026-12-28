import { type ChildProcess, spawn } from "node:child_process";
import { test as base, expect, type Page } from "@playwright/test";
import { createBlog, type Fixture, post, until } from "../fixtures/blog.ts";

export { expect, post };

type Running = { url: string; stop: () => Promise<void> };

async function startStudio(blog: Fixture, args: string[]): Promise<Running> {
  const child: ChildProcess = spawn(process.execPath, ["src/server/main.ts", "--no-open", ...args], {
    env: { ...process.env, STUDIO_DATA_DIR: blog.data }, stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => (output += chunk));
  child.stderr?.on("data", (chunk: Buffer) => (output += chunk));
  const url = await until(() => output.match(/http:\/\/\S+token=\S+/)?.[0], "Studio가 시작되지 않았습니다.", 15_000).catch((error: Error) => {
    child.kill("SIGKILL");
    throw new Error(`${error.message}\n${output}`);
  });
  return {
    url,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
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

export const test = base.extend<{ blog: Fixture; bare: Running; desk: Desk }>({
  blog: async ({}, use) => {
    const blog = await createBlog({
      "jpa/one.md": post("하나"),
      "jpa/crlf.md": post("윈도우 글").replaceAll("\n", "\r\n"),
      "security/two.md": post("둘", "두 번째 본문", "draft: true\n")
    });
    await use(blog);
    await blog.remove();
  },
  /** Studio before any blog was opened. */
  bare: async ({ blog }, use) => {
    const studio = await startStudio(blog, []);
    await use(studio);
    await studio.stop();
  },
  desk: async ({ page, blog }, use) => {
    const studio = await startStudio(blog, [blog.root]);
    await page.goto(studio.url);
    await page.getByRole("button", { name: "허용하고 열기" }).click();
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

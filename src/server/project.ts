import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { StudioError } from "./errors.ts";
import { type CommandResult, runProgram, type RunOptions } from "./process.ts";

/** The version of studio.config.json this Studio understands. */
export const PROTOCOL = 1;
const COMMANDS = ["check", "format", "newPost"] as const;
export type CommandName = (typeof COMMANDS)[number];
const FILES = ["snippets", "schema", "series", "tags"] as const;
export type FileName = (typeof FILES)[number];

export type Project = {
  root: string;
  name: string;
  contentDir: string;
  /** Repository-relative content folder with a trailing "/". */
  contentPrefix: string;
  /** Optional files Studio reads, as absolute paths inside the blog. */
  files: Partial<Record<FileName, string>>;
  commands: Record<CommandName, string[]>;
  /** Keeps running and turns Markdown into HTML. Missing when the blog is too old for it. */
  render?: string[];
  /** Missing when the blog is too old to be published from Studio. */
  publish?: {
    verify: string[];
    /** Repository paths Studio may commit. A trailing "/" means the whole folder. */
    paths: string[];
    /** A public JSON file whose `sha` is the deployed commit. */
    deployMeta: string;
  };
  fingerprint: string;
};

function invalid(message: string): StudioError {
  return new StudioError(422, "invalid-config", `studio.config.json: ${message}`);
}

export async function loadProject(folder: string): Promise<Project> {
  const root = await realpath(path.resolve(folder)).catch(() => {
    throw new StudioError(404, "not-found", `폴더를 찾을 수 없습니다: ${folder}`);
  });
  const file = path.join(root, "studio.config.json");
  const text = await readFile(file, "utf8").catch(() => {
    throw new StudioError(422, "no-config", `이 폴더에는 studio.config.json이 없습니다: ${root}\n블로그 저장소의 최상위 폴더인지 확인하고, 맞다면 블로그를 최신 main으로 업데이트해 주세요.`);
  });

  let config: Record<string, unknown>;
  try {
    config = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw invalid("JSON 형식이 올바르지 않습니다.");
  }

  if (typeof config.protocol !== "number") throw invalid("protocol이 없습니다.");
  if (config.protocol !== PROTOCOL) {
    const older = config.protocol < PROTOCOL ? "블로그" : "Studio";
    throw new StudioError(422, "protocol", `블로그 연결 버전이 맞지 않습니다(블로그 ${config.protocol}, Studio ${PROTOCOL}). ${older}를 업데이트해 주세요.`);
  }

  const contentPath = config.contentDir;
  if (typeof contentPath !== "string" || !contentPath) throw invalid("contentDir이 필요합니다.");
  const contentDir = await realpath(path.join(root, contentPath)).catch(() => {
    throw invalid(`contentDir 폴더가 없습니다: ${contentPath}`);
  });
  if (!isInside(root, contentDir)) throw invalid("contentDir은 블로그 폴더 안에 있어야 합니다.");
  if (!(await stat(contentDir)).isDirectory()) throw invalid("contentDir은 폴더여야 합니다.");

  const rawCommands = (config.commands ?? {}) as Record<string, unknown>;
  const commands = {} as Record<CommandName, string[]>;
  const readCommand = (name: string): string[] => {
    const command = rawCommands[name];
    if (!Array.isArray(command) || command.length < 2 || !command.every((part) => typeof part === "string")) {
      throw invalid(`commands.${name}이 필요합니다.`);
    }
    if (command[0] !== "node") throw invalid(`commands.${name}은 node로 시작해야 합니다.`);
    return command as string[];
  };
  for (const name of COMMANDS) commands[name] = readCommand(name);

  const files: Project["files"] = {};
  for (const name of FILES) {
    const entry = config[name];
    if (entry === undefined) continue;
    if (typeof entry !== "string" || !isInside(root, path.join(root, entry))) throw invalid(`${name}은 블로그 폴더 안의 파일이어야 합니다.`);
    files[name] = path.join(root, entry);
  }

  let publish: Project["publish"];
  if (rawCommands.verify !== undefined && config.publishable !== undefined && config.deployMeta !== undefined) {
    const paths = config.publishable;
    if (!Array.isArray(paths) || !paths.every((entry) => typeof entry === "string" && isInside(root, path.join(root, entry)))) {
      throw invalid("publishable은 블로그 폴더 안의 경로 목록이어야 합니다.");
    }
    const { deployMeta } = config;
    if (typeof deployMeta !== "string" || !/^(https:\/\/|http:\/\/127\.0\.0\.1:)/.test(deployMeta)) throw invalid("deployMeta는 https 주소여야 합니다.");
    publish = { verify: readCommand("verify"), paths: paths as string[], deployMeta };
  }

  const render = rawCommands.render === undefined ? undefined : readCommand("render");
  return {
    root,
    name: path.basename(root),
    contentDir,
    contentPrefix: `${path.relative(root, contentDir).split(path.sep).join("/")}/`,
    files,
    commands,
    ...(render ? { render } : {}),
    ...(publish ? { publish } : {}),
    fingerprint: createHash("sha256").update(JSON.stringify({ ...commands, render, verify: publish?.verify })).digest("hex")
  };
}

export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

export function dependenciesInstalled(project: Project): boolean {
  return existsSync(path.join(project.root, "node_modules", "astro", "package.json"));
}

/** Commands shown to the person before Studio runs anything from the folder. */
export function describeCommands(project: Project): string[] {
  return [...Object.values(project.commands), project.render, project.publish?.verify].flatMap((command) => (command ? [command.join(" ")] : []));
}

/** Runs a blog command, using the Node that runs Studio. `cwd` may be another checkout of the blog. */
export function runCommand(project: Project, name: CommandName | "verify", args: string[] = [], input = "", options: Partial<RunOptions> = {}): Promise<CommandResult> {
  const command = name === "verify" ? project.publish?.verify : project.commands[name];
  if (!command) throw invalid(`commands.${name}이 필요합니다.`);
  return runProgram(name, process.execPath, [...command.slice(1), ...args], { cwd: project.root, input, ...options });
}

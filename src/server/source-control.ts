import { createHash } from "node:crypto";
import { Git } from "./git.ts";
import { StudioError } from "./errors.ts";
import type { Project } from "./project.ts";

type Request = { action: string; value: string; version: string };

export async function sourceControl(project: Project, { action, value, version }: Request) {
  const git = new Git(project.root);
  const run = (...args: string[]) => git.run(["--literal-pathspecs", ...args], { timeout: 120_000 });
  const reject = (message: string): never => { throw new StudioError(409, "git", message); };
  if ((await run("rev-parse", "--show-prefix")).trim()) reject("블로그 루트에서 Git 저장소를 열어 주세요.");
  if (action === "base" || action === "lines") {
    if (!value.endsWith(".md") || value.includes("\\") || value.split("/").some(p => !p || p === ".." || p === ".")) reject("잘못된 경로입니다.");
    const path = project.contentPrefix + value;
    if (action === "lines") {
      if (!/^[1-9]\d{0,7},[1-9]\d{0,7}$/.test(version)) reject("줄 범위를 확인하세요.");
      return { log: await run("log", "-30", "--format=%h · %an · %as · %s", "--no-patch", "-L", version + ":" + path) };
    }
    const branch = (await run("branch", "--show-current")).trim();
    const tracked = await run("ls-tree", "--name-only", "HEAD", "--", path);
    return { branch, source: tracked ? await run("show", "HEAD:" + path) : "" };
  }
  const status = async () => {
    const raw = await run("status", "--porcelain=v1", "--no-renames", "-z", "-uall", "--branch");
    const [header, ...rows] = raw.split("\0");
    const files = rows.filter(Boolean).map(row => ({
      state: row.slice(0, 2), path: row.slice(3),
      conflict: /^(AA|DD|.U|U.)$/.test(row.slice(0, 2))
    }));
    const branch = (await run("branch", "--show-current")).trim();
    const head = (await run("rev-parse", "--verify", "HEAD")).trim();
    const tree = files.some(f => f.conflict) ? "" : await run("diff", "--cached", "--raw", "--no-abbrev", "-z");
    return { branch, header: header?.slice(3), files, prefix: project.contentPrefix,
      version: createHash("sha256").update(head + raw + tree).digest("hex") };
  };
  const snapshot = await status();
  const { files, branch } = snapshot;
  const file = files.find(f => f.path === value);
  if (action === "diff" || action === "index") {
    if (!file) reject("변경 목록을 새로 고쳐 주세요.");
    const diff = file?.state === "??" ? "추적되지 않는 파일입니다. 스테이징 후 차이를 확인할 수 있습니다."
      : await run("diff", "--no-ext-diff", "--no-textconv", "--no-color", ...(action === "index" ? ["--cached"] : []), "--", value);
    return { ...snapshot, diff };
  }
  if (action !== "status") {
    if (snapshot.version !== version) reject("저장소 상태가 바뀌었습니다. 새로 고친 뒤 다시 확인하세요.");
    const clean = () => { if (files.length) reject("변경 사항을 먼저 커밋하세요."); };
    switch (action) {
      case "stage":
      case "unstage":
        if (!file || (file.conflict && action === "unstage")) reject("파일 상태를 확인하세요.");
        if (file?.conflict && (await run("diff", "--", value)).match(/^[ +]{1,2}(?:<<<<<<<|>>>>>>>)/m)) reject("충돌 표시를 먼저 해결하세요.");
        await run(...(action === "stage" ? ["add"] : ["restore", "--staged"]), "--", value);
        break;
      case "commit":
        if (!branch || !value.trim() || files.some(f => f.conflict)) reject("브랜치, 충돌 상태와 커밋 메시지를 확인하세요.");
        await run("commit", "-m", value.trim());
        break;
      case "fetch": await run("fetch", "origin"); break;
      case "pull":
        clean();
        if (!branch) reject("먼저 브랜치를 선택하세요.");
        await run("pull", "--ff-only", "--no-rebase", "origin", "refs/heads/" + branch);
        break;
      case "push":
        if (!branch || files.some(f => f.conflict)) reject("브랜치와 충돌 상태를 확인하세요.");
        await run("push", "origin", "HEAD:refs/heads/" + branch);
        break;
      case "create":
      case "switch":
        clean();
        if (!value || value.startsWith("-") || value.includes("@{")) reject("브랜치 이름을 확인하세요.");
        await run("check-ref-format", "--branch", value);
        await run("switch", "--no-guess", ...(action === "create" ? ["-c"] : []), value);
        break;
      default: reject("지원하지 않는 Git 작업입니다.");
    }
  }
  return { ...(action === "status" ? snapshot : await status()),
    branches: (await run("branch", "--format=%(refname:short)")).trim().split("\n"),
    log: await run("log", "-10", "--format=%h %s") };
}

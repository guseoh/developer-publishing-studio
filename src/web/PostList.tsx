import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Issue, PostSummary, PublishRun } from "../shared/types.ts";
import { describeRun } from "./Publish.tsx";
import { Icon, Mark } from "./Icon.tsx";
import { Menu, type MenuItem } from "./Menu.tsx";
import { keysOf } from "./shortcuts.ts";
import { SidebarSplitter } from "./Splitter.tsx";
import { useStored } from "./stored.ts";

type Props = {
  posts: PostSummary[];
  runs: PublishRun[];
  onRun: (id: string) => void;
  current: string | null;
  issues: Issue[];
  blog: string;
  menu: MenuItem[];
  onOpen: (path: string) => void;
  onNew: () => void;
  onCollapse: () => void;
};

const labels = { changed: "미발행 수정", sync: "동기화 확인", unknown: "확인 전" };

export function PostList({ posts, runs, onRun, current, issues, blog, menu, onOpen, onNew, onCollapse }: Props) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"all" | "draft" | "attention">("all");
  const list = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const [outside, setOutside] = useState(false);
  const reveal = useRef(false);
  /** Names of the groups that were folded. */
  const [folded, setFolded] = useStored<string[]>("studio.folded", []);
  const drafts = posts.filter((post) => post.draft).length;
  // A draft is not finished yet, so what it lacks is no news.
  const blocked = useMemo(() => new Set(issues.filter((issue) => issue.severity === "block").map((issue) => issue.file)), [issues]);
  const byPost = useMemo(() => new Map(runs.map(run => [run.post, run])), [runs]);
  const attention = useMemo(() => new Set(posts.filter(post => {
    const run = byPost.get(post.path);
    return (run && run.state !== "done" && run.state !== "running") || post.publication === "changed" || post.publication === "sync";
  }).map(post => post.path)), [posts, byPost]);
  const searching = query.trim() !== "" || only === "attention";
  const groups = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = posts.filter((post) => (only === "all" || (only === "draft" ? post.draft : attention.has(post.path)))
      && words.every((word) => `${post.title} ${post.path} ${post.category}`.toLowerCase().includes(word)));
    return groupPosts(shown);
  }, [posts, only, query, attention]);
  const names = groups.map(([name]) => name);
  const allFolded = names.length > 0 && names.every((name) => folded.includes(name));
  const currentGroup = groups.find(([, entries]) => entries.some((entry) => entry.path === current))?.[0];
  const hidden = currentGroup === undefined || (!searching && folded.includes(currentGroup));

  useEffect(() => {
    if (!active.current) return;
    const observer = new IntersectionObserver(([entry]) => setOutside(!entry?.isIntersecting), { root: list.current });
    observer.observe(active.current);
    return () => observer.disconnect();
  }, [current, hidden, groups]);

  useLayoutEffect(() => {
    if (!reveal.current || !active.current) return;
    reveal.current = false;
    active.current.scrollIntoView({ block: "nearest" });
    active.current.focus({ preventScroll: true });
  });

  function revealCurrent() {
    const post = posts.find((entry) => entry.path === current);
    if (!post) return;
    const group = post.draft ? "쓰는 중" : post.category || "카테고리 없음";
    reveal.current = true;
    setQuery("");
    setOnly("all");
    setFolded(folded.filter((name) => name !== group));
  }

  return (
    <nav className="posts" aria-label="글 목록">
      <header className="posts-head">
        <Menu label={`블로그 메뉴: ${blog}`} className="posts-blog" align="start" items={menu}><Mark size={22} /><span>{blog}</span><Icon name="chevron" /></Menu>
        <button className="icon-button" aria-label="글 목록 접기" title={`글 목록 접기 (${keysOf("list")})`} onClick={onCollapse}><Icon name="sidebar" /></button>
      </header>
      <div className="posts-tools">
        <button className="new" onClick={onNew}><Icon name="plus" />새 글</button>
        <label className="search"><Icon name="search" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="글 찾기" aria-label="글 검색" /></label>
        <div className="posts-row">
          <div className="choice" role="group" aria-label="글 상태">
            <button aria-pressed={only === "all"} onClick={() => setOnly("all")}>전체 {posts.length}</button>
            <button aria-pressed={only === "draft"} onClick={() => setOnly("draft")}>초안 {drafts}</button>
            <button aria-pressed={only === "attention"} onClick={() => setOnly("attention")}>확인 필요 {attention.size}</button>
          </div>
          {current && (hidden || outside) && <button className="icon-button" aria-label="현재 글 찾기" title="현재 글 찾기" onClick={revealCurrent}><Icon name="pin" /></button>}
          {names.length > 1 && !searching && <button className="icon-button" aria-label={allFolded ? "모두 펼치기" : "모두 접기"} title={allFolded ? "모두 펼치기" : "모두 접기"} onClick={() => setFolded(allFolded ? [] : names)}><Icon name={allFolded ? "unfold" : "fold"} /></button>}
        </div>
      </div>
      <div className="posts-groups" ref={list}>
        {groups.map(([name, entries]) => {
          const open = searching || !folded.includes(name);
          return (
            <section key={name}>
              <h2>
                <button className="group" aria-expanded={open} disabled={searching} data-current={currentGroup === name} onClick={() => setFolded(open ? [...folded, name] : folded.filter((entry) => entry !== name))}>
                  <Icon name="chevron" /><span>{name}</span><span className="group-count">{entries.length}</span>
                </button>
              </h2>
              {open && <ul>
                {entries.map((post) => {
                  const run = byPost.get(post.path);
                  const label = run?.state === "failed" ? (run.step === "deploy" ? "배포 실패" : "발행 실패") : run && describeRun(run);
                  return (
                    <li key={post.path}>
                      <button ref={post.path === current ? active : undefined} className="post" title={`${post.title}\n${post.path}`} aria-current={post.path === current ? "page" : undefined} onClick={() => onOpen(post.path)}>
                        <span className="post-title">{post.title}</span>
                        {!post.draft && blocked.has(post.path) && <span className="tag-block">발행 막힘</span>}
                        {post.publication && <span className="tag-warn" title={post.comparedAt ? `저장된 원격 기준과 비교한 시각 ${new Date(post.comparedAt).toLocaleString("ko")}` : "원격 기준을 찾을 수 없습니다."}>{labels[post.publication]}</span>}
                      </button>
                      {run?.state === "done" && run.link && !post.draft && <a className="post-action" href={run.link.url} target="_blank" rel="noreferrer" aria-label={`${post.title} 공개 글 열기`}>공개 글 열기</a>}
                      {run && run.state !== "done" && <button className="post-action" onClick={() => onRun(run.id)} aria-label={`${post.title} ${label}`}>{label}</button>}
                    </li>
                  );
                })}
              </ul>}
            </section>
          );
        })}
        {groups.length === 0 && <p className="empty">{posts.length ? "조건에 맞는 글이 없습니다." : "아직 글이 없습니다. 새 글을 만들어 시작하세요."}</p>}
      </div>
      <SidebarSplitter />
    </nav>
  );
}

/** Posts being written come first, then the published ones by category. */
function groupPosts(posts: PostSummary[]): [string, PostSummary[]][] {
  const groups = new Map<string, PostSummary[]>();
  for (const post of [...posts.filter((entry) => entry.draft), ...posts.filter((entry) => !entry.draft)]) {
    const name = post.draft ? "쓰는 중" : post.category || "카테고리 없음";
    groups.set(name, [...(groups.get(name) ?? []), post]);
  }
  const [writing, published] = [groups.get("쓰는 중"), [...groups].filter(([name]) => name !== "쓰는 중").sort(([a], [b]) => a.localeCompare(b, "ko"))];
  return writing ? [["쓰는 중", writing], ...published] : published;
}

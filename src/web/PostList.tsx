import { useMemo, useState } from "react";
import type { Issue, PostSummary } from "../shared/types.ts";

type Props = { posts: PostSummary[]; current: string | null; issues: Issue[]; onOpen: (path: string) => void; onNew: () => void };

export function PostList({ posts, current, issues, onOpen, onNew }: Props) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"all" | "draft">("all");
  const drafts = posts.filter((post) => post.draft).length;
  const blocked = useMemo(() => new Set(issues.filter((issue) => issue.severity === "block").map((issue) => issue.file)), [issues]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = posts.filter((post) => (only === "all" || post.draft)
    && words.every((word) => `${post.title} ${post.path} ${post.category}`.toLowerCase().includes(word)));

  return (
    <nav className="posts" aria-label="글 목록">
      <div className="posts-tools">
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="제목, 경로, 카테고리" aria-label="글 검색" />
        <div className="posts-row"><div className="choice" role="group" aria-label="글 상태">
          <button aria-pressed={only === "all"} onClick={() => setOnly("all")}>전체 {posts.length}</button>
          <button aria-pressed={only === "draft"} onClick={() => setOnly("draft")}>초안 {drafts}</button>
        </div><button className="new" onClick={onNew}>새 글</button></div>
      </div>
      <ul>
        {shown.map((post) => (
          <li key={post.path}>
            <button className="post" aria-current={post.path === current ? "page" : undefined} onClick={() => onOpen(post.path)}>
              <span className="post-title">{post.title}</span>
              <span className="post-meta">
                {post.draft && <span className="tag-draft">초안</span>}
                {blocked.has(post.path) && <span className="tag-block">발행 막힘</span>}
                <span className="post-path">{post.path}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="empty">{posts.length ? "조건에 맞는 글이 없습니다." : "아직 글이 없습니다."}</p>}
    </nav>
  );
}

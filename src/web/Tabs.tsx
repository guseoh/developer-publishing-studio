import { useEffect, useRef } from "react";
import type { PostSummary } from "../shared/types.ts";
import { Icon } from "./Icon.tsx";
import { Menu } from "./Menu.tsx";
import { keysOf } from "./shortcuts.ts";

type Props = {
  dirty: boolean;
  onNew: () => void;
  onMove: (from: string, to: string) => void;
  onMenu: (path: string) => void;
  posts: PostSummary[]; current: string | null; pinned: string[]; onOpen: (path: string) => void; onClose: (path: string) => void };

/** The open posts, side by side. */
export function Tabs({ posts, current, pinned, onOpen, onClose, dirty, onNew, onMove, onMenu }: Props) {
  const strip = useRef<HTMLUListElement>(null);
  useEffect(() => {
    strip.current?.querySelector("[data-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, posts.length, pinned]);
  useEffect(() => {
    const element = strip.current!;
    const wheel = (event: WheelEvent) => {
      if (event.deltaX || element.scrollWidth <= element.clientWidth) return;
      event.preventDefault();
      element.scrollLeft += event.deltaY;
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  return (
    <nav className="tabs" aria-label="열린 글">
      <ul ref={strip}>
        {posts.map((post) => (
          <li
            key={post.path} className="tab" data-current={post.path === current}
            draggable
            onDragStart={event => event.dataTransfer.setData("application/x-inkit-tab", post.path)}
            onDragOver={event => { if (event.dataTransfer.types.includes("application/x-inkit-tab")) event.preventDefault(); }}
            onDrop={event => {
              const from = event.dataTransfer.getData("application/x-inkit-tab");
              if (from && from !== post.path) onMove(from, post.path);
            }}
            onContextMenu={event => { event.preventDefault(); onMenu(post.path); }}
            // The middle button closes. Without this it would start scrolling.
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) onClose(post.path);
            }}
          >
            <button className="tab-open" title={`${post.title}\n${post.path}`} aria-current={post.path === current ? "page" : undefined} onClick={() => onOpen(post.path)}>
              {pinned.includes(post.path) && <span className="pin" aria-label="고정됨"><Icon name="pin" /></span>}
              {dirty && current === post.path && <i className="dirty-dot" title="저장 대기" />}
              <span>{post.title}</span>
            </button>
            <button className="tab-close" aria-label={`${post.title} 탭 닫기`} title={post.path === current ? `닫기 (${keysOf("close-tab")})` : "닫기"} onClick={() => onClose(post.path)}><Icon name="close" /></button>
          </li>
        ))}
        <li><button className="icon-button" aria-label="새 탭에서 글 작성" onClick={onNew}><Icon name="plus" /></button></li>
      </ul>
      {posts.length > 1 && <Menu label="열린 글 목록" items={posts.map((post) => ({
        label: post.title, detail: post.path, selected: post.path === current, run: () => onOpen(post.path)
      }))}><Icon name="chevron" /></Menu>}
    </nav>
  );
}

import { useEffect, useRef } from "react";
import type { PostSummary } from "../shared/types.ts";
import { Icon } from "./Icon.tsx";
import { keysOf } from "./shortcuts.ts";

type Props = { posts: PostSummary[]; current: string | null; onOpen: (path: string) => void; onClose: (path: string) => void };

/** The open posts, side by side. */
export function Tabs({ posts, current, onOpen, onClose }: Props) {
  const strip = useRef<HTMLUListElement>(null);
  useEffect(() => {
    strip.current?.querySelector("[data-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, posts.length]);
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
            // The middle button closes. Without this it would start scrolling.
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) onClose(post.path);
            }}
          >
            <button className="tab-open" title={`${post.title}\n${post.path}`} aria-current={post.path === current ? "page" : undefined} onClick={() => onOpen(post.path)}><span>{post.title}</span></button>
            <button className="tab-close" aria-label={`${post.title} 탭 닫기`} title={post.path === current ? `닫기 (${keysOf("close-tab")})` : "닫기"} onClick={() => onClose(post.path)}><Icon name="close" /></button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

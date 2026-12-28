import { type RefObject, useEffect, useRef, useState } from "react";
import { api } from "./api.ts";
import type { Heading } from "./headings.ts";
import { ConflictError } from "./document-session.ts";
import { MarkdownView } from "./markdown-view.ts";

type Props = {
  post: string;
  text: string;
  online: boolean;
  headings: Heading[];
  /** The editor's scrolling element and its first visible line. The preview follows them. */
  sheet: RefObject<HTMLElement | null>;
  topLine: () => number;
  onHeading: (heading: Heading) => void;
  onLink: (href: string) => void;
};

/** What is being written, rendered with the blog's own Markdown plugins. */
export function PreviewPane({ post, text, online, headings, sheet, topLine, onHeading, onLink }: Props) {
  const [problem, setProblem] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<MarkdownView | null>(null);
  const latest = useRef({ topLine, onLink });
  latest.current = { topLine, onLink };
  /** The text to show next. While one is being rendered, only the newest one waits. */
  const job = useRef<{ wanted: { post: string; text: string } | null; busy: boolean }>({ wanted: null, busy: false });

  useEffect(() => {
    view.current = new MarkdownView(stage.current!, host.current!, (href) => latest.current.onLink(href));
    const element = sheet.current;
    const follow = () => view.current?.scrollToLine(latest.current.topLine());
    element?.addEventListener("scroll", follow, { passive: true });
    return () => {
      element?.removeEventListener("scroll", follow);
      view.current = null;
    };
  }, [sheet]);

  useEffect(() => {
    const { current } = job;
    current.wanted = { post, text };
    if (current.busy) return;
    current.busy = true;
    void (async () => {
      while (current.wanted && view.current) {
        const next = current.wanted;
        current.wanted = null;
        try {
          const { html } = await api.render(next.post, next.text);
          // Another post may have been opened meanwhile.
          if (current.wanted && (current.wanted as { post: string }).post !== next.post) continue;
          if (view.current?.show(next.post, html)) view.current.scrollToLine(latest.current.topLine());
          setProblem("");
        } catch (error) {
          // The editor already says that the file is gone.
          setProblem(error instanceof ConflictError ? "" : (error as Error).message);
        }
      }
      current.busy = false;
    })();
  }, [post, text, online]);

  const empty = !text.replace(/^---\n[\s\S]*?\n---(\n|$)/, "").trim();
  return (
    <section className="preview" aria-label="미리보기">
      <header className="pane-head">
        <h2>미리보기</h2>
        {headings.length > 0 && (
          <select aria-label="제목으로 이동" value="" onChange={(event) => onHeading(headings[Number(event.target.value)]!)}>
            <option value="" disabled hidden>제목으로 이동</option>
            {headings.map((heading, index) => <option key={heading.line} value={index}>{"\u2003".repeat(Math.max(0, heading.depth - 2))}{heading.text}</option>)}
          </select>
        )}
      </header>
      {problem && <p className="preview-problem" role="status">{problem}</p>}
      <div className="stage" ref={stage} tabIndex={0}>
        {empty && <p className="preview-empty">본문을 쓰면 여기에 보입니다.</p>}
        <div ref={host} />
      </div>
    </section>
  );
}

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./api.ts";
import type { Heading } from "./headings.ts";
import { ConflictError } from "./document-session.ts";
import { MarkdownView } from "./markdown-view.ts";
import { Dialog } from "./Dialogs.tsx";
import { Icon } from "./Icon.tsx";
import { Menu } from "./Menu.tsx";
import { useStored } from "./stored.ts";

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
  expanded: boolean;
  mobile: boolean; setMobile: (value: boolean) => void;
  onExpand: () => void;
  onClose: () => void;
};

/** What is being written, rendered with the blog's own Markdown plugins. */
export function PreviewPane({ post, text, online, headings, sheet, topLine, onHeading, onLink, expanded, onExpand, onClose, mobile, setMobile }: Props) {
  const [problem, setProblem] = useState("");
  const [phoneWidth, setPhoneWidth] = useStored("studio.phoneWidth", 390);
  const [sync, setSync] = useStored("studio.previewSync", true);
  const [wrap, setWrap] = useStored("studio.previewWrap", false);
  const [active, setActive] = useState<number>();
  const [image, setImage] = useState<{ src: string; alt: string } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<MarkdownView | null>(null);
  const latest = useRef({ topLine, onLink, sync, expanded });
  latest.current = { topLine, onLink, sync, expanded };
  const reading = useRef<ReturnType<MarkdownView["position"]>>(null);
  /** The text to show next. While one is being rendered, only the newest one waits. */
  const job = useRef<{ wanted: { post: string; text: string } | null; busy: boolean }>({ wanted: null, busy: false });

  useEffect(() => {
    const scroller = stage.current!;
    view.current = new MarkdownView(scroller, host.current!, (href) => latest.current.onLink(href),
      (img) => setImage({ src: img.currentSrc || img.src, alt: img.alt }));
    const element = sheet.current;
    const follow = () => {
      if (latest.current.sync && !latest.current.expanded) view.current?.scrollToLine(latest.current.topLine());
    };
    let frame = 0;
    const updateHeading = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setActive(view.current?.currentHeading()));
    };
    scroller.addEventListener("scroll", updateHeading, { passive: true });
    element?.addEventListener("scroll", follow, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", updateHeading);
      element?.removeEventListener("scroll", follow);
      view.current = null;
    };
  }, [sheet]);

  useLayoutEffect(() => {
    view.current?.restore(reading.current);
    reading.current = null;
    setActive(view.current?.currentHeading());
  }, [expanded, wrap, mobile, phoneWidth]);

  function changeLayout(change: () => void) {
    reading.current = view.current?.position() ?? null;
    change();
  }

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
          const follow = latest.current.sync && !latest.current.expanded;
          if (view.current?.show(next.post, html, follow)) view.current.scrollToLine(follow ? latest.current.topLine() : 1);
          setActive(view.current?.currentHeading());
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
    <section className="preview" aria-label="미리보기" data-wrap={wrap} data-mobile={mobile}>
      <header className="pane-head">
        <h2>미리보기</h2>
        <button className="icon-button" aria-label="스크롤 연동" title="스크롤 연동" aria-pressed={sync} onClick={() => {
          setSync(!sync);
          if (!sync) view.current?.scrollToLine(topLine());
        }}><Icon name="sync" /></button>
        {headings.length > 0 && <Menu label="목차" items={headings.map((heading) => ({
          label: heading.text, depth: heading.depth, selected: active === heading.line,
          run: () => {
            if (sync) onHeading(heading);
            view.current?.scrollToLine(heading.line);
            stage.current?.focus({ preventScroll: true });
          }
        }))}><Icon name="outline" /></Menu>}
        {mobile && <select aria-label="모바일 폭" value={phoneWidth} onChange={event => changeLayout(() => setPhoneWidth(Number(event.target.value)))}>
          {[360, 390, 430].map(width => <option key={width} value={width}>{width}px</option>)}
        </select>}
        <button className="icon-button" aria-label="코드 줄바꿈" title="코드 줄바꿈" aria-pressed={wrap} onClick={() => changeLayout(() => setWrap(!wrap))}><Icon name="wrap" /></button>
        <button className="icon-button" aria-label="모바일 본문 폭" title={"모바일 본문 폭 " + phoneWidth + "px"} aria-pressed={mobile} onClick={() => changeLayout(() => setMobile(!mobile))}><Icon name="phone" /></button>
        <button className="icon-button" aria-label={expanded ? "분할 복귀" : "미리보기 확대"} title={expanded ? "분할 복귀" : "미리보기 확대"} onClick={() => changeLayout(onExpand)}><Icon name={expanded ? "shrink" : "expand"} /></button>
        <button className="icon-button" aria-label="미리보기 닫기" title="미리보기 닫기" onClick={onClose}><Icon name="close" /></button>
      </header>
      {problem && <p className="preview-problem" role="status">{problem} · 미리보기가 최신 내용과 다를 수 있습니다.</p>}
      <div className="stage" ref={stage} tabIndex={0}>
        {empty && <p className="preview-empty">본문을 쓰면 여기에 보입니다.</p>}
        <div ref={host} style={mobile ? { maxWidth: phoneWidth } : undefined} />
      </div>
      {image && <Dialog title={image.alt || "이미지 확대"} onClose={() => setImage(null)} actions={<button onClick={() => setImage(null)}>닫기</button>}>
        <img className="preview-image" src={image.src} alt={image.alt} />
      </Dialog>}
    </section>
  );
}

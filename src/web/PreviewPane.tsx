import { useEffect, useRef, useState } from "react";
import type { PreviewStatus } from "../shared/types.ts";
import { api } from "./api.ts";
import type { Heading } from "./headings.ts";
import { Icon } from "./Icon.tsx";
import { LABELS } from "./InfoForm.tsx";

const WIDTHS = { pc: 1280, mobile: 390 } as const;
type Device = keyof typeof WIDTHS;

type Props = {
  post: string;
  status: PreviewStatus;
  url: string | undefined;
  headings: Heading[];
  staleReason: string | null;
  onRetry: () => void;
  onHeading: (heading: Heading) => void;
  /** Opens the post that keeps the dev server from starting. */
  onOpen: (post: string) => void;
};

/** The blog's real dev server in a frame, laid out at a real device width. */
export function PreviewPane({ post, status, url, headings, staleReason, onRetry, onHeading, onOpen }: Props) {
  const [device, setDevice] = useState<Device>("pc");
  const [anchor, setAnchor] = useState("");
  const [reload, setReload] = useState(0);
  const [ready, setReady] = useState<string | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => setAnchor(""), [url]);

  const width = WIDTHS[device];
  const scale = Math.min(1, size.width / width);
  const address = status.state === "running" && status.url && url ? `${status.url}${url}` : null;
  const page = address === ready ? address : null;
  useEffect(() => {
    if (!address) return;
    let left = false;
    // After waiting in vain the page is shown anyway, because its error helps.
    const show = () => {
      if (!left) setReady(address);
    };
    api.previewReady(post).then(show, show);
    return () => {
      left = true;
    };
  }, [address, post]);

  return (
    <section className="preview" aria-label="미리보기">
      <header className="pane-head">
        <div className="choice" role="group" aria-label="화면 폭">
          <button aria-pressed={device === "pc"} onClick={() => setDevice("pc")}><Icon name="desktop" />PC</button>
          <button aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}><Icon name="phone" />모바일</button>
        </div>
        {headings.length > 0 && (
          <select aria-label="제목으로 이동" value={anchor} onChange={(event) => {
            setAnchor(event.target.value);
            const heading = headings.find((entry) => entry.id === event.target.value);
            if (heading) onHeading(heading);
          }}>
            <option value="">제목으로 이동</option>
            {headings.map((heading) => <option key={heading.id} value={heading.id}>{"\u2003".repeat(Math.max(0, heading.depth - 2))}{heading.text}</option>)}
          </select>
        )}
        {page && <button className="icon-button" aria-label="미리보기 새로고침" title="새로고침" onClick={() => setReload((value) => value + 1)}><Icon name="refresh" /></button>}
        {page && <a className="icon-button" href={page} target="_blank" rel="noreferrer" aria-label="브라우저에서 열기" title="브라우저에서 열기"><Icon name="external" /></a>}
      </header>
      {page && staleReason && <p className="preview-stale" role="status">{staleReason}</p>}
      <div className="stage" ref={stage}>
        {page && size.width > 0 && (
          <iframe
            key={reload}
            title="블로그 미리보기"
            src={anchor ? `${page}#${encodeURIComponent(anchor)}` : page}
            sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
            style={{ width, height: size.height / scale, transform: `scale(${scale})`, marginLeft: Math.max(0, (size.width - width) / 2) }}
          />
        )}
        {!page && (
          <div className="preview-empty">
            {status.state === "failed"
              ? <Failure status={status} post={post} onRetry={onRetry} onOpen={onOpen} />
              : <p className="busy">{status.state === "running" ? "이 글의 화면을 준비하고 있습니다." : "블로그 개발 서버를 시작하고 있습니다."}</p>}
          </div>
        )}
      </div>
    </section>
  );
}

function Failure({ status, post, onRetry, onOpen }: Pick<Props, "status" | "post" | "onRetry" | "onOpen">) {
  const { cause } = status;
  if (!cause) return <><h2>미리보기를 시작하지 못했습니다</h2><pre>{status.message}</pre><button onClick={onRetry}>다시 시작</button></>;
  return <>
    <h2>{cause.post === post ? "이 글의 글 정보" : "다른 글의 글 정보"} 때문에 미리보기가 멈췄습니다</h2>
    <p>블로그 개발 서버는 글 정보가 맞지 않는 글이 하나라도 있으면 시작하지 못합니다. 고쳐서 저장하면 자동으로 다시 시작합니다.</p>
    <dl><dt>글</dt><dd>{cause.post}</dd><dt>항목</dt><dd>{cause.fields.map((field) => LABELS[field] ?? field).join(", ")}</dd></dl>
    <div className="row">
      {cause.post !== post && <button className="primary" onClick={() => onOpen(cause.post)}>그 글 열기</button>}
      <button onClick={onRetry}>다시 시작</button>
    </div>
  </>;
}

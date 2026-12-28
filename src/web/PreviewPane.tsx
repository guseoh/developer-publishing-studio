import { useEffect, useRef, useState } from "react";
import type { PreviewStatus } from "../shared/types.ts";
import { api } from "./api.ts";
import type { Heading } from "./headings.ts";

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
};

/** The blog's real dev server in a frame, laid out at a real device width. */
export function PreviewPane({ post, status, url, headings, staleReason, onRetry, onHeading }: Props) {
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
          <button aria-pressed={device === "pc"} onClick={() => setDevice("pc")}>PC</button>
          <button aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}>모바일</button>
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
        {page && <button onClick={() => setReload((value) => value + 1)}>새로고침</button>}
        {page && <a href={page} target="_blank" rel="noreferrer">새 탭에서 열기</a>}
      </header>
      {staleReason && <p className="preview-stale" role="status">{staleReason}</p>}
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
              ? <><p>미리보기를 시작하지 못했습니다.</p><pre>{status.message}</pre><button onClick={onRetry}>다시 시작</button></>
              : <p>{status.state === "running" ? "이 글의 화면을 준비하고 있습니다." : "블로그 개발 서버를 시작하고 있습니다."}</p>}
          </div>
        )}
      </div>
    </section>
  );
}

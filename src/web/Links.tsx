import { useEffect, useRef, useState } from "react";
import { lineLabel } from "../shared/lines.ts";
import type { ExternalLink, PostSummary } from "../shared/types.ts";
import { api } from "./api.ts";
import { Dialog } from "./Dialogs.tsx";
import { places } from "./Images.tsx";

type Props = { posts: PostSummary[]; /** Start with the links of the open post, or with the whole blog when null. */ post: string | null; onOpen: (post: string, line: number) => void; onClose: () => void };

const STATES = {
  broken: ["끊김", "tag-block"], unsure: ["확인 필요", "tag-warn"], unknown: ["확인 전", "tag-draft"], except: ["예외", "tag-draft"], ok: ["열림", "tag-draft"]
} as const;
const ORDER = Object.keys(STATES);
const stateOf = (link: ExternalLink): keyof typeof STATES => (link.exception !== undefined ? "except" : link.result?.state ?? "unknown");
/** Shown as it reads, not as it is sent. */
const readable = (url: string) => {
  try {
    return decodeURI(url).replace(/^https?:\/\//, "").replace(/\/$/, "");
  } catch {
    return url;
  }
};

export function LinksDialog({ posts, post, onOpen, onClose }: Props) {
  const [links, setLinks] = useState<ExternalLink[] | null>(null);
  const [mine, setMine] = useState(post !== null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  /** The address whose exception is being written. */
  const [excepting, setExcepting] = useState<{ url: string; reason: string } | null>(null);
  const scope = mine ? post ?? "" : "";
  const latest = useRef(scope);
  latest.current = scope;

  const load = async () => {
    const list = await api.links(scope);
    // The other list was chosen while this one was on its way.
    if (latest.current === scope) setLinks(list);
  };
  const fail = (reason: Error) => setError(reason.message);
  useEffect(() => {
    setLinks(null);
    setError("");
    load().catch(fail);
  }, [scope]);
  useEffect(() => {
    if (!checking) return;
    const timer = setInterval(() => void load().catch(() => undefined), 700);
    return () => clearInterval(timer);
  }, [checking, scope]);

  const check = () => {
    setChecking(true);
    setError("");
    api.checkLinks(scope, true).then(load).catch(fail).finally(() => setChecking(false));
  };
  const except = (url: string, reason: string) => {
    setError("");
    api.exceptLink(url, reason).then(() => {
      setExcepting(null);
      return load();
    }).catch(fail);
  };
  const sorted = [...links ?? []].sort((a, b) => ORDER.indexOf(stateOf(a)) - ORDER.indexOf(stateOf(b)) || a.url.localeCompare(b.url));
  const title = (path: string) => posts.find((entry) => entry.path === path)?.title ?? path;

  return (
    <Dialog title="외부 링크 확인" onClose={onClose} actions={<>
      <button className="primary" disabled={checking || !links?.length} onClick={check}>{checking ? "확인하는 중" : "지금 확인"}</button>
      <button onClick={onClose}>닫기</button>
    </>}>
      <div className="asset-tools">
        {post && <div className="choice" role="group" aria-label="보기">
          <button aria-pressed={mine} disabled={checking} onClick={() => setMine(true)}>이 글</button>
          <button aria-pressed={!mine} disabled={checking} onClick={() => setMine(false)}>모든 글</button>
        </div>}
        <p className="hint">발행할 때도 확인하며, 끊긴 링크가 있으면 멈춥니다. 블로그 안의 링크는 글을 저장할 때마다 문제 목록에 나옵니다.</p>
      </div>
      {error && <p className="setup-error" role="alert">{error}</p>}
      {links?.length === 0 && <p className="empty">외부 링크가 없습니다.</p>}
      <ul className="assets" aria-label="외부 링크">
        {sorted.map((link) => {
          const state = stateOf(link);
          const open = excepting?.url === link.url;
          return (
            <li key={link.url}>
              <span className={`${STATES[state][1]} asset-state`}>{STATES[state][0]}</span>
              <div className="asset-text">
                <a href={link.url} target="_blank" rel="noreferrer">{readable(link.url)}</a>
                <p className="asset-uses">
                  {(link.exception ?? (state === "ok" ? "" : link.result?.message)) && <span>{link.exception ?? link.result?.message}</span>}
                  {places(link.uses).map((use) => <button key={use.post} onClick={() => onOpen(use.post, use.line)}>{mine ? lineLabel(use.line, posts.find((entry) => entry.path === use.post)?.infoLines) : title(use.post)}</button>)}
                </p>
                {open && <form className="asset-reason" onSubmit={(event) => {
                  event.preventDefault();
                  if (excepting.reason.trim()) except(link.url, excepting.reason);
                }}>
                  <input autoFocus aria-label="예외로 두는 이유" placeholder="이유 (예: 로그인해야 열리는 페이지)" value={excepting.reason} onChange={(event) => setExcepting({ url: link.url, reason: event.target.value })} autoComplete="off" />
                  <button type="submit" disabled={!excepting.reason.trim()}>저장</button>
                  <button type="button" onClick={() => setExcepting(null)}>취소</button>
                </form>}
              </div>
              {state === "except" && <button onClick={() => except(link.url, "")}>예외 해제</button>}
              {(state === "broken" || state === "unsure") && !open && <button onClick={() => setExcepting({ url: link.url, reason: "" })}>예외로 두기</button>}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

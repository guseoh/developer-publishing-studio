import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./api.ts";

type DialogProps = { title: string; children: ReactNode; actions: ReactNode; onClose: () => void; /** Makes the content a form. */ onSubmit?: () => void; /** Off for content that needs little room. */ wide?: boolean };

export function Dialog({ title, children, actions, onClose, onSubmit, wide = !onSubmit }: DialogProps) {
  const element = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = element.current!;
    dialog.showModal();
    // Closing, not only removing, makes the page behind it usable again and returns the focus.
    return () => dialog.close();
  }, []);
  const content = <>{children}<footer>{actions}</footer></>;
  return (
    <dialog ref={element} className={wide ? undefined : "narrow"} aria-labelledby="dialog-title" onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}>
      <h2 id="dialog-title">{title}</h2>
      {onSubmit ? <form onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}>{content}</form> : content}
    </dialog>
  );
}

export function Comparison({ before, after }: { before: string; after: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let view: { destroy: () => void } | undefined;
    let closed = false;
    void import("./comparison.ts").then(({ showComparison }) => {
      if (!closed && host.current) view = showComparison(host.current, before, after);
    });
    return () => {
      closed = true;
      view?.destroy();
    };
  }, [before, after]);
  return <div className="comparison" ref={host} />;
}

const time = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
const day = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" });

type Entry = { id: string; name: string; detail?: string; tip?: string };
type Version = { source: string; /** What it was before, for a version that was one deliberate change. */ before?: string };
type HistoryKind = "saves" | "commits";

const HISTORY: Record<HistoryKind, { title: string; empty: string; restore: string; list: (path: string) => Promise<{ entries: Entry[]; shallow?: boolean }>; read: (path: string, id: string) => Promise<Version> }> = {
  saves: {
    title: "저장 기록", restore: "이 기록으로 되돌리기",
    empty: "아직 기록이 없습니다. 글을 고쳐 저장하면 고치기 전 내용이 여기에 남습니다.",
    list: async (path) => ({ entries: (await api.snapshots(path)).map(({ id, savedAt }) => ({ id, name: time.format(new Date(savedAt)) })) }),
    read: api.snapshot
  },
  commits: {
    title: "커밋 기록", restore: "이 커밋의 글로 되돌리기",
    empty: "아직 커밋한 적이 없는 글입니다. 발행하면 여기에 남습니다.",
    list: async (path) => {
      const { commits, shallow } = await api.commits(path);
      return { shallow, entries: commits.map(({ id, author, date, subject }) => ({ id, name: subject, detail: `${day.format(new Date(date))} ${author}`, tip: `${id.slice(0, 7)} ${subject}` })) };
    },
    read: api.commit
  }
};

type HistoryProps = { kind: HistoryKind; path: string; text: string; /** The entry to show first. */ first?: string | undefined; onRestore: (source: string) => void; onClose: () => void };

export function History({ kind, path, text, first, onRestore, onClose }: HistoryProps) {
  const { title, empty, restore, list: load, read } = HISTORY[kind];
  const [list, setList] = useState<Entry[] | null>(null);
  const [selected, setSelected] = useState<{ id: string; version: Version | null } | null>(null);
  const [shallow, setShallow] = useState(false);
  const [showChange, setShowChange] = useState(kind === "commits");
  const [error, setError] = useState("");
  const wanted = useRef("");
  const entries = useRef<HTMLUListElement>(null);

  const select = useCallback((id: string) => {
    wanted.current = id;
    setError("");
    setSelected({ id, version: null });
    read(path, id).then(
      (version) => wanted.current === id && setSelected({ id, version }),
      (reason: Error) => wanted.current === id && setError(reason.message)
    );
  }, [path, read]);
  useEffect(() => {
    load(path).then(({ entries, shallow: cut = false }) => {
      setShallow(cut);
      setList(entries);
      const start = entries.find((entry) => entry.id === first) ?? entries[0];
      if (start) select(start.id);
    }, (reason: Error) => setError(reason.message));
  }, [first, load, path, select]);

  // The commit of a line can be far down the list.
  useEffect(() => {
    entries.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [list]);

  const version = selected?.version;
  const change = showChange && version?.before !== undefined;
  const [before, after] = !version ? ["", ""] : change ? [version.before!, version.source] : [text, version.source];
  return (
    <Dialog title={title} onClose={onClose} actions={<>
      {/* Only next to what it would do to the text. */}
      {!showChange && <button className="primary" disabled={!version || version.source === text} onClick={() => version && onRestore(version.source)}>{restore}</button>}
      <button onClick={onClose}>닫기</button>
    </>}>
      {error && <p className="setup-error" role="alert">{error}</p>}
      {shallow && <p className="hint">이 컴퓨터의 블로그 폴더에는 최근 커밋만 있어, 오래된 변경이 가장 오래된 커밋에 몰려 보입니다. 블로그 폴더의 터미널에서 <code>git fetch --unshallow</code>를 한 번 실행하면 전체 기록이 나옵니다.</p>}
      {list?.length === 0 && <p className="empty">{empty}</p>}
      {list && list.length > 0 && <>
        {kind === "commits" && <div className="history-view" role="group" aria-label="보기">
          <button aria-pressed={showChange} onClick={() => setShowChange(true)}>이 커밋에서 바뀐 내용</button>
          <button aria-pressed={!showChange} onClick={() => setShowChange(false)}>지금 글과 비교</button>
          <p className="hint">{showChange ? "초록 줄을 더하고 빨간 줄을 뺀 커밋입니다." : "되돌리면 빨간 줄이 없어지고 초록 줄이 생깁니다."}</p>
        </div>}
        <div className="history">
          <ul aria-label="기록" ref={entries}>
            {list.map((entry) => <li key={entry.id}><button title={entry.tip} aria-pressed={selected?.id === entry.id} onClick={() => select(entry.id)}>
              <span>{entry.name}</span>{entry.detail && <small>{entry.detail}</small>}
            </button></li>)}
          </ul>
          {version && (before === after
            ? <p className="empty">{change ? "글의 내용은 바뀌지 않은 커밋입니다." : "지금 내용과 같습니다."}</p>
            : <Comparison before={before} after={after} />)}
        </div>
      </>}
    </Dialog>
  );
}

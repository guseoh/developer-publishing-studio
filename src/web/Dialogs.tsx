import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Snapshot } from "../shared/types.ts";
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

export function History({ path, text, onRestore, onClose }: { path: string; text: string; onRestore: (source: string) => void; onClose: () => void }) {
  const [list, setList] = useState<Snapshot[] | null>(null);
  const [selected, setSelected] = useState<{ id: string; source: string } | null>(null);
  const [error, setError] = useState("");

  const select = (id: string) => {
    api.snapshot(path, id).then(({ source }) => setSelected({ id, source }), (reason: Error) => setError(reason.message));
  };
  useEffect(() => {
    api.snapshots(path).then((entries) => {
      setList(entries);
      if (entries[0]) select(entries[0].id);
    }, (reason: Error) => setError(reason.message));
  }, [path]);

  return (
    <Dialog title="저장 기록" onClose={onClose} actions={<>
      <button className="primary" disabled={!selected || selected.source === text} onClick={() => selected && onRestore(selected.source)}>이 기록으로 되돌리기</button>
      <button onClick={onClose}>닫기</button>
    </>}>
      {error && <p className="setup-error" role="alert">{error}</p>}
      {list?.length === 0 && <p className="empty">아직 기록이 없습니다. 글을 고쳐 저장하면 고치기 전 내용이 여기에 남습니다.</p>}
      {list && list.length > 0 && (
        <div className="history">
          <ul aria-label="기록">
            {list.map((entry) => <li key={entry.id}><button aria-pressed={selected?.id === entry.id} onClick={() => select(entry.id)}>{time.format(new Date(entry.savedAt))}</button></li>)}
          </ul>
          {selected && (selected.source === text
            ? <p className="empty">지금 내용과 같습니다.</p>
            : <Comparison before={text} after={selected.source} />)}
        </div>
      )}
    </Dialog>
  );
}

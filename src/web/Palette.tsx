import { useState } from "react";
import { Dialog } from "./Dialogs.tsx";

export type Choice = { label: string; detail?: string; run: () => void };

export function Palette({ title, items, close }: { title: string; items: Choice[]; close: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const visible = items.filter(item => (item.label + " " + (item.detail ?? "")).toLowerCase().includes(query.trim().toLowerCase()));
  function choose(item?: Choice) {
    if (!item) return;
    close();
    item.run();
  }
  return <Dialog title={title} wide={false} onClose={close} actions={<button onClick={close}>닫기</button>}>
    <input autoFocus type="search" aria-label={title + " 검색"} placeholder="검색" value={query}
      onChange={e => { setQuery(e.target.value); setIndex(0); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") { event.preventDefault(); choose(visible[index]); }
        if (!visible.length || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        const next = (index + (event.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length;
        setIndex(next);
        event.currentTarget.nextElementSibling?.children[next]?.scrollIntoView({ block: "nearest" });
      }} />
    <div className="choices">
      {visible.map((item, i) => <button key={i} aria-current={index === i} onClick={() => choose(item)}>
        {item.label}<small>{item.detail}</small>
      </button>)}
      {!visible.length && <p>검색 결과가 없습니다.</p>}
    </div>
  </Dialog>;
}

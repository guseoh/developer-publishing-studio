import { type KeyboardEvent, type PointerEvent, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { useStored } from "./stored.ts";

const gap = 12;

function limits(space: number, stacked: boolean) {
  // Leave room to drag even when the usual pane heights fill a short window.
  const compact = stacked && space < 460;
  const writing = stacked ? (compact ? 150 : 240) : 420;
  const preview = stacked ? (compact ? 110 : 180) : 360;
  if (space < writing + preview) {
    const ratio = Math.round(100 * writing / (writing + preview));
    return { min: ratio, max: ratio };
  }
  const min = Math.max(25, Math.ceil(100 * writing / space));
  const max = Math.min(75, Math.floor(100 * (space - preview) / space));
  return { min: Math.min(min, max), max };
}

export function Splitter() {
  const seam = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, stacked: false });
  const [horizontal, setHorizontal] = useStored("studio.split", 50);
  const [vertical, setVertical] = useStored("studio.split.vertical", 50);
  const [draft, setDraft] = useState<number | null>(null);

  useLayoutEffect(() => {
    const desk = seam.current!.parentElement!;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = desk;
      setSize(old => ({
        width, height,
        stacked: width < (old.stacked ? 860 : 840)
      }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(desk);
    return () => observer.disconnect();
  }, []);

  const { stacked } = size;
  const space = Math.max(0, (stacked ? size.height : size.width) - gap);
  const { min, max } = limits(space, stacked);
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const saved = stacked ? vertical : horizontal;
  const preferred = Number.isFinite(saved) ? saved : 50;
  const share = clamp(draft ?? preferred);
  const save = stacked ? setVertical : setHorizontal;

  useLayoutEffect(() => {
    const desk = seam.current!.parentElement!;
    const pixels = space * share / 100;
    desk.style.setProperty("--split", `${pixels}px`);
    return () => { desk.style.removeProperty("--split"); };
  }, [space, share]);

  return <ResizeHandle
    handle={seam} stacked={stacked} min={min} max={max} value={share} initial={50}
    label={stacked ? "편집과 미리보기 높이" : "편집과 미리보기 폭"}
    scale={space / 100} onChange={setDraft} onSave={save}
  />;
}

export function SidebarSplitter() {
  const seam = useRef<HTMLDivElement>(null);
  const [saved, save] = useStored("studio.sidebarWidth", 268);
  const [draft, setDraft] = useState<number | null>(null);
  const [max, setMax] = useState(420);
  const width = Math.min(max, Math.max(200, draft ?? (Number.isFinite(saved) ? saved : 268)));

  useLayoutEffect(() => {
    const workbench = seam.current!.closest<HTMLElement>(".workbench")!;
    const measure = () => setMax(Math.max(200, Math.min(420, workbench.clientWidth - 420 - gap)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(workbench);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const workbench = seam.current!.closest<HTMLElement>(".workbench")!;
    workbench.style.setProperty("--sidebar-width", `${width}px`);
    return () => { workbench.style.removeProperty("--sidebar-width"); };
  }, [width]);

  return <ResizeHandle
    handle={seam} stacked={false} min={200} max={max} value={width} initial={268}
    label="글 목록 너비" scale={1} onChange={setDraft} onSave={save} sidebar
  />;
}

type HandleProps = {
  handle: RefObject<HTMLDivElement | null>;
  stacked: boolean;
  min: number;
  max: number;
  value: number;
  initial: number;
  label: string;
  scale: number;
  onChange: (value: number | null) => void;
  onSave: (value: number) => void;
  sidebar?: boolean;
};

function ResizeHandle({ handle, stacked, min, max, value, initial, label, scale, onChange, onSave, sidebar }: HandleProps) {
  const drag = useRef<{ pointer: number; offset: number; start: number } | null>(null);
  const clamp = (next: number) => Math.max(min, Math.min(max, Math.round(next)));
  const display = sidebar ? `글 목록 ${value}px` : `편집 ${value}% · 미리보기 ${100 - value}%`;

  function cancel() {
    drag.current = null;
    onChange(null);
  }

  useLayoutEffect(() => {
    cancel();
  }, [stacked]);

  function position(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
    return stacked ? event.clientY - bounds.top : event.clientX - bounds.left;
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current || min === max) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, offset: position(event) - scale * value, start: value };
    onChange(value);
  }

  function pointerShare(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return null;
    return clamp((position(event) - active.offset) / scale);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const next = pointerShare(event);
    if (next !== null) onChange(next);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    // Pointer up can arrive before React paints the last pointer move.
    const next = pointerShare(event);
    if (next === null) return;
    if (next !== drag.current?.start) onSave(next);
    cancel();
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (drag.current) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.currentTarget.releasePointerCapture(drag.current.pointer);
        cancel();
      }
      return;
    }
    const back = stacked ? "ArrowUp" : "ArrowLeft";
    const forward = stacked ? "ArrowDown" : "ArrowRight";
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    const step = (event.shiftKey ? 10 : 2) * (sidebar ? 5 : 1);
    const next = clamp(value + (event.key === back ? -step : step));
    if (next !== value) onSave(next);
  }

  return (
    <div
      ref={handle} className="seam" role="separator" tabIndex={0}
      aria-label={label}
      aria-orientation={stacked ? "horizontal" : "vertical"}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
      aria-valuetext={display}
      data-dragging={drag.current !== null}
      onPointerDown={start} onPointerMove={move} onPointerUp={finish}
      onLostPointerCapture={event => { if (drag.current?.pointer === event.pointerId) cancel(); }}
      onKeyDown={keyDown} onDoubleClick={() => onSave(initial)}
    >
      {drag.current && <span aria-hidden="true">{display}</span>}
    </div>
  );
}

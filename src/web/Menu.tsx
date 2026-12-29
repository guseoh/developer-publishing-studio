import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";

export type MenuItem = { label: string; keys?: string; detail?: string; selected?: boolean; depth?: number; run: () => void };
type Props = { label: string; items: MenuItem[]; className?: string; align?: "start" | "end"; children?: ReactNode };

/** A button that opens a short list of commands. */
export function Menu({ label, items, className = "icon-button", align = "end", children }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = list.current!;
    const place = () => {
      const bounds = button.current!.getBoundingClientRect();
      const above = bounds.top - 10;
      const below = window.innerHeight - bounds.bottom - 10;
      const upward = menu.scrollHeight > below && above > below;
      menu.dataset.side = upward ? "above" : "below";
      menu.style.maxHeight = `${upward ? above : below}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const selected = list.current?.querySelector<HTMLElement>("[aria-current]");
    (selected ?? list.current?.querySelector<HTMLElement>("[role=menuitem]"))?.focus();
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const left = () => setOpen(false);
    addEventListener("pointerdown", outside, true);
    addEventListener("blur", left);
    return () => {
      removeEventListener("pointerdown", outside, true);
      removeEventListener("blur", left);
    };
  }, [open]);

  const move = (step: number) => {
    const entries = [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const index = entries.indexOf(document.activeElement as HTMLElement);
    entries[(index + step + entries.length) % entries.length]?.focus();
  };

  return (
    <div className="menu" ref={root}>
      <button ref={button} className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={children ? undefined : label} onClick={() => setOpen(!open)}>
        {children ?? <Icon name="more" />}
      </button>
      {open && (
        <div className="menu-list" data-align={align} role="menu" aria-label={label} ref={list} onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            button.current?.focus();
          } else if (event.key === "ArrowDown") move(1);
          else if (event.key === "ArrowUp") move(-1);
          else if (event.key === "Tab") setOpen(false);
          else return;
          if (event.key !== "Tab") event.preventDefault();
        }}>
          {items.map((item, index) => (
            <button key={item.detail ?? index} role="menuitem" aria-current={item.selected || undefined} tabIndex={-1}
              style={item.depth ? { paddingLeft: 10 + (item.depth - 1) * 12 } : undefined} onClick={() => {
              setOpen(false);
              item.run();
            }}>
              <span>{item.label}{item.detail && <small>{item.detail}</small>}</span>
              {item.selected && <span aria-hidden="true">✓</span>}
              {item.keys && <kbd>{item.keys}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

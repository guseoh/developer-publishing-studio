import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";

export type MenuItem = { label: string; keys?: string; run: () => void };
type Props = { label: string; items: MenuItem[]; className?: string; align?: "start" | "end"; children?: ReactNode };

/** A button that opens a short list of commands. */
export function Menu({ label, items, className = "icon-button", align = "end", children }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    // The preview is another page: clicking it only shows as this window losing the focus.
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
          {items.map((item) => (
            <button key={item.label} role="menuitem" tabIndex={-1} onClick={() => {
              setOpen(false);
              item.run();
            }}><span>{item.label}</span>{item.keys && <kbd>{item.keys}</kbd>}</button>
          ))}
        </div>
      )}
    </div>
  );
}

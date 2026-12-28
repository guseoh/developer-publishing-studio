import { type RefObject, useEffect, useRef } from "react";
import type { MarkdownEditor } from "./editor.ts";

/** Everything it shows and does is also there without a mouse, so it stays hidden from assistive tools. */
export function MinimapView({ editor }: { editor: RefObject<MarkdownEditor | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => editor.current?.showMinimap(canvas.current!), [editor]);
  return <canvas className="minimap" ref={canvas} aria-hidden="true" />;
}

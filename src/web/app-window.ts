/** The connection to the Windows app around this page. In a browser nothing here does anything. */
type Host = EventTarget & { postMessage: (message: string) => void };
const host = (window as { chrome?: { webview?: Host } }).chrome?.webview;

/** Answers whether the window may close now. */
let guard: (() => Promise<boolean>) | null = null;

export function beforeClose(answer: () => Promise<boolean>): () => void {
  guard = answer;
  return () => {
    guard = null;
  };
}

export const closeWindow = (): void => host?.postMessage("close");

export function connectWindow(): void {
  if (!host) return;
  host.addEventListener("message", (event) => {
    if ((event as MessageEvent).data !== "closing") return;
    void (guard?.() ?? Promise.resolve(true)).then((ready) => host.postMessage(ready ? "close" : "stay"), () => host.postMessage("stay"));
  });
  // The title bar takes the colour of the page below it.
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const tell = () => {
    const channels = getComputedStyle(document.documentElement).backgroundColor.match(/\d+/g)?.slice(0, 3) ?? [];
    host.postMessage(`theme #${channels.map((value) => Number(value).toString(16).padStart(2, "0")).join("")} ${dark.matches ? "dark" : "light"}`);
  };
  dark.addEventListener("change", tell);
  tell();
}

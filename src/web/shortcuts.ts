export type CommandId =
  | "save" | "format" | "preview" | "list" | "next-tab" | "previous-tab" | "close-tab"
  | "bold" | "italic" | "inline" | "quote" | "unquote" | "codeblock" | "details"
  | "up" | "down" | "focus" | "reopen-tab";

type Shortcut = {
  id: CommandId;
  label: string;
  /** The physical key. The typed character differs while Hangul input is on. */
  code: string;
  /** Every shortcut needs Ctrl, except where this is false. */
  ctrl?: false;
  shift?: boolean;
  alt?: boolean;
  /** Works only while the text editor has the focus. */
  editor: boolean;
};

export const SHORTCUTS: Shortcut[] = [
  { id: "save", label: "지금 저장", code: "KeyS", editor: false },
  { id: "format", label: "포맷", code: "KeyL", alt: true, editor: false },
  { id: "list", label: "글 목록 접고 펼치기", code: "Digit1", ctrl: false, alt: true, editor: false },
  { id: "preview", label: "미리보기 접고 펼치기", code: "Digit2", ctrl: false, alt: true, editor: false },
  { id: "focus", label: "집중 모드 전환", code: "Digit3", ctrl: false, alt: true, editor: false },
  { id: "reopen-tab", label: "최근 닫은 탭 다시 열기", code: "KeyT", shift: true, editor: false },
  { id: "next-tab", label: "다음 탭", code: "Tab", editor: false },
  { id: "previous-tab", label: "이전 탭", code: "Tab", shift: true, editor: false },
  { id: "close-tab", label: "탭 닫기", code: "KeyW", editor: false },
  { id: "bold", label: "굵게", code: "KeyB", editor: true },
  { id: "italic", label: "기울임", code: "KeyI", editor: true },
  { id: "inline", label: "인라인 코드", code: "KeyE", editor: true },
  { id: "quote", label: "인용 한 단계 더하기", code: "KeyX", editor: true },
  { id: "unquote", label: "인용 한 단계 빼기", code: "KeyX", shift: true, editor: true },
  { id: "codeblock", label: "코드 블록", code: "KeyE", alt: true, editor: true },
  { id: "details", label: "접는 상자(details)", code: "KeyD", alt: true, editor: true },
  { id: "up", label: "한 줄 위로 스크롤", code: "ArrowUp", editor: true },
  { id: "down", label: "한 줄 아래로 스크롤", code: "ArrowDown", editor: true }
];

type Key = Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

export function findShortcut(event: Key): Shortcut | undefined {
  const ctrl = event.ctrlKey || event.metaKey;
  return SHORTCUTS.find((entry) => ctrl === (entry.ctrl ?? true) && entry.code === event.code && event.altKey === Boolean(entry.alt) && event.shiftKey === Boolean(entry.shift));
}

export function keyName({ code, ctrl, alt, shift }: Shortcut): string {
  const key = { ArrowUp: "↑", ArrowDown: "↓" }[code] ?? code.replace(/^(Key|Digit)/, "");
  return [...(ctrl === false ? [] : ["Ctrl"]), ...(alt ? ["Alt"] : []), ...(shift ? ["Shift"] : []), key].join("+");
}

export const keysOf = (id: CommandId): string => keyName(SHORTCUTS.find((entry) => entry.id === id)!);

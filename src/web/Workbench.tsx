import { Palette, type Choice } from "./Palette.tsx";
import { GitPanel } from "./GitPanel.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Issue, Library, PostSummary, StudioState } from "../shared/types.ts";
import { api, listen } from "./api.ts";
import { Comparison, Dialog, History } from "./Dialogs.tsx";
import { FormatChanges } from "./FormatChanges.tsx";
import { beforeClose, closeWindow } from "./app-window.ts";
import type { Suggestions } from "./assist.ts";
import { DocumentSession, type SaveState } from "./document-session.ts";
import { type Left, MarkdownEditor, type ReadingPosition } from "./editor.ts";
import { AddImage, NewPost, NewSeries, Shortcuts } from "./Forms.tsx";
import { setField } from "../shared/frontmatter.ts";
import { findHeadings } from "./headings.ts";
import { Icon } from "./Icon.tsx";
import { ImagesDialog } from "./Images.tsx";
import { type Change, InfoForm, isEditable, isUnfinished, seriesChanges } from "./InfoForm.tsx";
import { LineCommit } from "./LineCommit.tsx";
import { LinksDialog } from "./Links.tsx";
import { MinimapView } from "./MinimapView.tsx";
import { Menu } from "./Menu.tsx";
import { imageTargets, linkTargets, suggestImageName } from "./names.ts";
import { PostList } from "./PostList.tsx";
import { PreviewPane } from "./PreviewPane.tsx";
import { Problems } from "./Problems.tsx";
import { Splitter } from "./Splitter.tsx";
import { describeRun, PublishSheet } from "./Publish.tsx";
import { type CommandId, findShortcut, keysOf } from "./shortcuts.ts";
import { useStored } from "./stored.ts";
import { neighbour, stepTab, withTab } from "./tabs.ts";
import { Tabs } from "./Tabs.tsx";
import { infoLines } from "../shared/lines.ts";

const SAVE_LABEL: Record<SaveState["kind"], string> = { saved: "저장됨", dirty: "변경됨", saving: "저장 중", conflict: "충돌 발생", error: "저장 실패" };

const pathFromHash = () => {
  try {
    return decodeURIComponent(location.hash.slice(1)) || null;
  } catch {
    return null;
  }
};

const NO_LIBRARY: Library = { snippets: [], fields: [], series: [], tags: [], images: [], warnings: [] };
/** Menu entries under "/" for commands that also have a shortcut. */
const SLASH: [CommandId, string, string][] = [
  ["quote", "quote", "인용 한 단계 더하기"], ["unquote", "unquote", "인용 한 단계 빼기"], ["codeblock", "code", "코드 블록"], ["inline", "inline", "인라인 코드"],
  ["bold", "bold", "굵게"], ["italic", "italic", "기울임"], ["format", "format", "포맷"]
];

type Props = { initial: StudioState; onReload: (state: StudioState) => void; onSwitch: () => void };

export function Workbench({ initial, onReload, onSwitch }: Props) {
  const [panel, setPanel] = useState<"빠른 열기" | "명령 팔레트" | "목차" | "탭 작업" | "Git" | "HEAD 비교" | "충돌 해결" | "줄 기록" | null>(null);
  const [lineLog, setLineLog] = useState("");
  const [tabTarget, setTabTarget] = useState("");
  const [mobile, setMobile] = useState(false);
  const [revision, setRevision] = useState(0);
  const [base, setBase] = useState<{ path: string; source: string; branch: string }>();
  const [changes, setChanges] = useState<number[]>([]);
  const [inline, setInline] = useStored("studio.inlineBlame", false);
  const [showChanges, setShowChanges] = useStored("studio.gitMarks", true);
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [check, setCheck] = useState(initial.check);
  const [runs, setRuns] = useState(initial.publish);
  /** The run whose sheet is open. */
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  /** The posts with a tab, also those of another blog or a deleted file, which are not shown. */
  const [tabs, setTabs] = useStored<string[]>("studio.tabs", []);
  const [pinned, setPinned] = useStored<string[]>("studio.pinned", []);
  const [closed, setClosed] = useState<string[]>([]);
  const [text, setText] = useState("");
  /** The line with the cursor. */
  const [line, setLine] = useState(1);
  const [column, setColumn] = useState(1);
  const [savedAt, setSavedAt] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [online, setOnline] = useState(true);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"conflict" | "new-post" | "new-series" | "shortcuts" | "close" | "outside" | { tool: "images" | "links"; post: string | null } | { formatted: string; before: string } | { history: "saves" | "commits"; first?: string } | null>(null);
  const [showList, setShowList] = useStored<boolean>("studio.list", true);
  const [showPreview, setShowPreview] = useStored<boolean>("studio.preview", true);
  const [expanded, setExpanded] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const reviewed = useRef(new Map<string, string>());
  const problems = useRef<HTMLElement>(null);
  const [showProblems, setShowProblems] = useStored<boolean>("studio.problems", false);
  /** Whether the form shows its entries. What is complete stays folded. */
  const [showInfo, setShowInfo] = useState(false);
  /** The title in the header takes over once the one on the sheet is out of sight. */
  const [scrolled, setScrolled] = useState(false);
  /** Shows the front matter as text below the form too. */
  const [showSource, setShowSource] = useState(false);
  const [quoteKey, setQuoteKey] = useStored<boolean>("studio.quoteKey", true);
  const [hideMarks, setHideMarks] = useStored<boolean>("studio.hideMarks", true);
  const [minimap, setMinimap] = useStored<boolean | "auto">("studio.minimap", "auto");
  const [focused, setFocused] = useState(false);
  const focusPosition = useRef<ReadingPosition | null>(null);
  const focusStart = useRef<{ path: string | null; position: ReadingPosition; text: string; scrollTop: number } | null>(null);
  const [library, setLibrary] = useState(NO_LIBRARY);
  /** Images waiting for a name and a description, one dialog at a time. */
  /** The text before another program changed the open post. */
  const [outside, setOutside] = useState<string | null>(null);
  const [images, setImages] = useState<{ file: File; line: number }[]>([]);

  const sheet = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<MarkdownEditor | null>(null);
  const session = useRef<DocumentSession | null>(null);
  const opening = useRef(0);
  /** The post on its way to the screen, so that a quick second Ctrl+Tab counts from there. */
  const target = useRef<string | null>(null);
  /** How the posts in the other tabs were left. */
  const left = useRef(new Map<string, Left>());
  const pendingLine = useRef<number | null>(null);
  /** Put the cursor back into the text once the post is on screen. */
  const pendingFocus = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  /** Return to the text once the open dialog is gone. */
  const refocus = useRef(false);
  /** The latest values, for callbacks the editor keeps for as long as a post is open. */
  const latest = useRef<{ publishing: boolean; run: (id: CommandId) => void; goTo: (line: number) => void; suggestions: () => Suggestions; addFiles: (files: File[]) => void }>(null!);

  const postRequest = useRef(0);
  const loadPosts = useCallback(() => {
    const request = ++postRequest.current;
    api.posts().then(list => {
      if (request === postRequest.current) setPosts(list);
    }, (error: Error) => setNotice(error.message));
  }, []);

  const loadLibrary = useCallback(() => api.library().then((value) => {
    setLibrary(value);
    if (value.warnings.length) setNotice(value.warnings.join(" "));
  }, (error: Error) => setNotice(error.message)), []);

  const closeDocument = useCallback(() => {
    session.current?.dispose();
    session.current = null;
    editor.current?.destroy();
    editor.current = null;
    setCurrent(null);
    setExpanded(false);
    setFocused(false);
    setText("");
    setShowSource(false);
    setImages([]);
    setOutside(null);
    setSave({ kind: "saved" });
  }, []);

  /** Whether the open post can be left. One whose text is not on disk yet stays. */
  const settle = useCallback(async () => {
    if (!session.current || await session.current.flush()) return true;
    const { state } = session.current;
    if (state.kind === "conflict" && state.disk) setDialog("conflict");
    else setNotice(state.kind === "conflict" ? "이 글의 파일이 삭제됐습니다. 위에서 먼저 어떻게 할지 골라 주세요." : "저장하지 못한 내용이 있어 이 글에 머물렀습니다.");
    return false;
  }, []);

  /** Resolves to true once the post is on screen. */
  const openPost = useCallback(async (path: string, line?: number, focus = false): Promise<boolean> => {
    const ticket = (opening.current += 1);
    target.current = null;
    if (session.current?.path === path) {
      if (line) latest.current.goTo(line);
      else if (focus) editor.current?.view.focus();
      return true;
    }
    target.current = path;
    try {
      const document = await api.read(path);
      // Saving comes last, so that nothing typed while the file was read is lost.
      if (ticket !== opening.current || !(await settle())) return false;
      if (ticket !== opening.current || !host.current || !sheet.current) return false;
      const from = session.current?.path ?? null;
      const writing = editor.current !== null && window.document.activeElement === editor.current.view.contentDOM;
      if (from && editor.current) left.current.set(from, editor.current.leave());
      const before = left.current.get(path);
      closeDocument();
      setNotice("");
      const next = new DocumentSession(document, api, {
        onState: (state) => {
          setSave(state);
          if (state.kind === "saved" && next.savedAt) {
            setSavedAt(next.savedAt.toLocaleTimeString("ko-KR"));
          }
        },
        onReplace: (source) => {
          editor.current?.replace(source);
          setText(source);
        },
        // After several changes in a row, the way back is still the text from before the first.
        onOutside: (before) => setOutside((value) => value ?? before),
        isComposing: () => editor.current?.composing ?? false
      });
      session.current = next;
      editor.current = new MarkdownEditor(sheet.current, host.current, document.source, before, {
        onEdit: (value) => {
          next.edit(value);
          setText(value);
        },
        onLine: (line, column) => {
          setLine(line);
          setColumn(column);
        },
        onFiles: (files) => latest.current.addFiles(files),
        suggestions: () => latest.current.suggestions()
      });
      setCurrent(path);
      setExpanded(false);
      setTabs((list) => withTab(list, path, from));
      setText(document.source);
      setLine(editor.current.line);
      setColumn(editor.current.column);
      setSavedAt("");
      setShowInfo(isUnfinished(document.source));
      sheet.current.scrollTop = 0;
      pendingLine.current = line ?? null;
      pendingFocus.current = focus || writing;
      history.replaceState(null, "", `#${encodeURIComponent(path)}`);
      localStorage.setItem("studio.last", path);
      return true;
    } catch (error) {
      setNotice(error instanceof Error && error.message !== "conflict" ? error.message : `글을 찾을 수 없습니다: ${path}`);
      return false;
    } finally {
      if (ticket === opening.current) target.current = null;
    }
  }, [closeDocument, setTabs, settle]);

  // The effects below subscribe once and read the latest state through refs.
  useEffect(() => {
    const seen = { check: initial.revision, publish: initial.revision };
    let previousRuns = initial.publish;
    const stop = listen((event) => {
      if (event.type in seen) seen[event.type as keyof typeof seen] = event.revision;
      if (event.type === "check") setCheck(event.check);
      if (event.type === "publish") {
        setRuns(event.runs);
        if (event.runs.some(run => (run.state === "done" || run.state === "review") &&
          !previousRuns.some(old => old.id === run.id && old.state === run.state))) loadPosts();
        previousRuns = event.runs;
      }
      if (event.type === "library") void loadLibrary();
      if (event.type === "project") api.state().then(onReload, () => undefined);
      if (event.type === "file") {
        loadPosts();
        if (event.path === session.current?.path) session.current.external(event.hash, event.own);
      }
    }, () => {
      setOnline(true);
      loadPosts();
      void loadLibrary();
      void session.current?.refresh();
      api.state().then((state) => {
        if (!state.project?.trusted) return onReload(state);
        // An event that came while this answer was on its way is newer.
        if (state.revision >= seen.check) setCheck(state.check);
        if (state.revision >= seen.publish) setRuns(state.publish);
      }, (error: Error) => setNotice(error.message));
    }, () => setOnline(false));
    const first = pathFromHash();
    if (first) void openPost(first);
    else {
      // Goes on with the last post, unless it is gone or belongs to another blog.
      const last = localStorage.getItem("studio.last");
      if (last) api.posts().then((list) => {
        if (!opening.current && list.some((entry) => entry.path === last)) void openPost(last);
      }, () => undefined);
    }
    return () => {
      stop();
      session.current?.dispose();
      editor.current?.destroy();
      session.current = null;
      editor.current = null;
    };
  }, [loadLibrary, loadPosts, onReload, openPost]);

  useEffect(() => beforeClose(async () => {
    const saved = await (session.current?.flush() ?? true);
    if (saved && !latest.current.publishing) return true;
    setShown(null);
    setImages([]);
    setDialog("close");
    return false;
  }), []);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (!session.current?.hasUnsavedText) return;
      void session.current.flush();
      event.preventDefault();
    };
    const keys = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey && !event.altKey && event.code === "KeyP" && !event.isComposing && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        event.stopPropagation();
        setPanel(event.shiftKey ? "명령 팔레트" : "빠른 열기");
        return;
      }
      const shortcut = findShortcut(event);
      if (!shortcut || (shortcut.editor && !editor.current?.view.contentDOM.contains(event.target as Node))) return;
      if (shortcut.id === "quote" && !quoteKey) return;
      // Handled before the editor and the browser, which use some of these keys.
      event.preventDefault();
      event.stopPropagation();
      if (!document.querySelector("dialog[open]")) latest.current.run(shortcut.id);
    };
    // A file dropped beside the editor would otherwise replace this page.
    const drop = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    addEventListener("beforeunload", leave);
    addEventListener("keydown", keys, true);
    addEventListener("dragover", drop);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("beforeunload", leave);
      removeEventListener("keydown", keys, true);
      removeEventListener("dragover", drop);
      removeEventListener("drop", drop);
    };
  }, [quoteKey]);

  const post = posts.find((entry) => entry.path === current);
  const mine = useMemo(() => check.issues.filter((issue) => issue.file === current), [check.issues, current]);
  useEffect(() => {
    // Line numbers only match once the checked text is the text on screen.
    if (save.kind === "saved") editor.current?.showIssues(mine);
  }, [mine, save.kind]);
  const editable = useMemo(() => current !== null && isEditable(text, library), [current, text, library]);
  useLayoutEffect(() => editor.current?.hideInfo(editable && !showSource), [current, editable, showSource]);
  useLayoutEffect(() => editor.current?.hideMarks(hideMarks), [current, hideMarks]);
  useLayoutEffect(() => {
    const position = focusPosition.current;
    focusPosition.current = null;
    if (!position || !editor.current) return;
    editor.current.focus();
    editor.current.scrollBack(position);
    if (!focused) {
      focusStart.current = null;
      return;
    }
    // Wrapping can put the same character on a different visual line. Keep the
    // original anchor for a round trip unless the reader moved or edited.
    const frame = requestAnimationFrame(() => {
      if (sheet.current) focusStart.current = { path: current, position, text, scrollTop: sheet.current.scrollTop };
    });
    return () => cancelAnimationFrame(frame);
  }, [focused]);
  useEffect(() => {
    const before = current ? left.current.get(current) : undefined;
    if (pendingFocus.current) editor.current?.view.focus();
    if (pendingLine.current) latest.current.goTo(pendingLine.current);
    else if (before) editor.current?.scrollBack(before);
    pendingLine.current = null;
    pendingFocus.current = false;
  }, [current]);
  useEffect(() => {
    // Things that went wrong stay until they are read or replaced.
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    document.title = post ? `${post.title} - Inkit` : "Inkit";
  }, [post?.title]);
  useEffect(() => {
    if (save.kind !== "conflict") setDialog((value) => (value === "conflict" ? null : value));
  }, [save.kind]);

  const covered = dialog !== null || images.length > 0 || shown !== null;
  useEffect(() => {
    if (covered || !editor.current) return;
    if (refocus.current || document.activeElement === editor.current.view.contentDOM) editor.current.focus();
    refocus.current = false;
  }, [covered, showPreview]);

  useEffect(() => {
    if (!current) return;
    let stale = false;
    const update = () => api.base(current).then(result => {
      if (!stale) setBase({ ...result, path: current });
    }, () => { if (!stale) setBase(undefined); });
    void update();
    window.addEventListener("focus", update);
    return () => { stale = true; window.removeEventListener("focus", update); };
  }, [current, revision, runs]);
  const original = base?.path === current ? base : undefined;
  useEffect(() => {
    const timer = setTimeout(() => setChanges(editor.current?.markChanges(showChanges ? original?.source : undefined) ?? []), 250);
    return () => clearTimeout(timer);
  }, [original, current, showChanges, text]);

  const headings = useMemo(() => findHeadings(text), [text]);
  const infoIssues = mine.filter((issue) => issue.rule === "frontmatter" && issue.severity === "block");
  const unsettled = infoIssues.length > 0;
  useEffect(() => {
    if (unsettled) setShowInfo(true);
  }, [current, unsettled]);
  const stats = useMemo(() => {
    const body = text.replace(/^---\n[\s\S]*?\n---(\n|$)/, "");
    const letters = body.replace(/\s/g, "").length;
    return { letters, minutes: Math.ceil(letters / 500), images: body.match(/!\[.*?\]\(|!\[\[/g)?.length ?? 0, info: infoLines(text) };
  }, [text]);
  const blocked = mine.filter((issue) => issue.severity === "block").length;
  const warnings = mine.length - blocked;
  const checking = check.state === "running" || check.state === "idle";
  const issueLabel = check.state === "failed" ? "검사 실패" : checking ? "검사 중"
    : blocked ? `발행 막힘 ${blocked}` : warnings ? `주의 ${warnings}` : "문제 없음";
  const activeRun = runs.find((run) => run.post === current && run.state === "running");
  useEffect(() => {
    for (const id of reviewed.current.keys()) {
      if (!runs.some((run) => run.id === id && (run.state === "running" || run.state === "review"))) reviewed.current.delete(id);
    }
  }, [runs]);

  const go = (issue: Issue) => {
    if (issue.fix === "format") {
      if (issue.file === current) format();
      else void openPost(issue.file).then(opened => { if (opened) format(); });
      return;
    }
    if (posts.some((entry) => entry.path === issue.file)) void openPost(issue.file, issue.line);
  };
  const restore = (source: string) => {
    // The way back, also after Studio was closed.
    if (current) void api.keep(current, text).catch(() => undefined);
    applyEdit(source);
  };
  const applyEdit = (source: string) => {
    editor.current?.replace(source, { edit: true });
    setDialog(null);
    refocus.current = true;
  };
  const format = () => {
    const before = editor.current?.text ?? text;
    const sessionAtStart = session.current;
    api.format(before).then(({ source }) => {
      if (session.current !== sessionAtStart || editor.current?.text !== before) return;
      if (source === before) setNotice("이미 포맷이 맞습니다.");
      else setDialog({ formatted: source, before });
    }, (error: Error) => setNotice(error.message));
  };
  /** Opens what is going on with this post, or starts with checking it. */
  const publish = async (path: string, again = false) => {
    const known = runs.find((entry) => entry.post === path);
    const changed = known?.state === "review" && session.current?.path === path && reviewed.current.get(known.id) !== session.current.text;
    const stale = changed || known?.state === "done" || (known?.state === "failed" && !known.pull && known.retry?.includes("prepare"));
    if (known && !stale && !again) return setShown(known.id);
    if (preparing) return;
    setPreparing(true);
    const document = session.current;
    const source = document?.path === path ? document.text : undefined;
    try {
      if (document?.path === path) {
        if (!(await document.flush())) {
          setShown(null);
          return setNotice("저장하지 못한 내용이 있어 발행을 시작하지 않았습니다.");
        }
        const result = await api.check();
        if (session.current !== document) return;
        if (document.text !== source || document.hasUnsavedText || document.state.kind !== "saved") {
          setShown(null);
          return setNotice("검사 중 글이 바뀌었습니다. 발행을 다시 눌러 최신 내용을 확인하세요.");
        }
        if (result.state === "failed" || result.issues.some((issue) => issue.file === path && issue.severity === "block")) {
          flushSync(() => {
            setCheck(result);
            setShown(null);
            setShowProblems(true);
          });
          problems.current?.focus();
          return;
        }
      }
      const run = await api.publish(path);
      if (source !== undefined) reviewed.current.set(run.id, source);
      setRuns((list) => (list.some((entry) => entry.id === run.id) ? list : [...list, run]));
      if (session.current === document) setShown(run.id);
    } catch (error) {
      setShown(null);
      setNotice((error as Error).message);
    } finally {
      setPreparing(false);
    }
  };
  const shownRun = runs.find((run) => run.id === shown);
  /** Goes to a line, or to the form when it shows that line instead. */
  const goTo = (line: number) => {
    if (editor.current?.goToLine(line) !== false || !sheet.current) return;
    sheet.current.scrollTop = 0;
    flushSync(() => setShowInfo(true));
    const named = mine.find((issue) => issue.line === line)?.message.match(/`(\w+)`/)?.[1];
    sheet.current.querySelector<HTMLElement>(`[data-field="${named ?? "title"}"] :is(input, textarea, select)`)?.focus();
  };
  const changeInfo = (changes: Change[]) => {
    if (!editor.current) return;
    try {
      const order = library.fields.map((field) => field.name);
      const source = changes.reduce((value, { key, value: next, date }) => setField(value, key, next, { order, date }), editor.current.text);
      editor.current.replace(source, { edit: true });
    } catch (error) {
      setNotice((error as Error).message);
    }
  };
  const addFiles = (files: File[]) => {
    const pictures = files.filter((file) => file.type.startsWith("image/"));
    if (pictures.length < files.length) setNotice("이미지 파일만 넣을 수 있습니다.");
    if (!current || !editor.current || !pictures.length) return;
    const { line } = editor.current;
    setImages(pictures.map((file) => ({ file, line })));
  };
  const openTabs = tabs.flatMap((path) => posts.find((entry) => entry.path === path) ?? [])
    .sort((a, b) => Number(pinned.includes(b.path)) - Number(pinned.includes(a.path)));
  const paths = openTabs.map((entry) => entry.path);
  const recent = closed.find((path) => !paths.includes(path) && posts.some((post) => post.path === path));
  const forget = (gone: string[]) => {
    setTabs((list) => list.filter((path) => !gone.includes(path)));
    setPinned((list) => list.filter((path) => !gone.includes(path)));
    setClosed((list) => [...gone.toReversed(), ...list.filter((path) => !gone.includes(path))].slice(0, 20));
    for (const path of gone) left.current.delete(path);
  };
  const closeOthers = (rightOnly: boolean) => {
    const start = rightOnly && current ? paths.indexOf(current) + 1 : 0;
    forget(paths.slice(start).filter((path) => path !== current && !pinned.includes(path)));
  };
  const toggleFocus = () => {
    if (!editor.current) return;
    if (expanded) {
      setExpanded(false);
      return;
    }
    const start = focusStart.current;
    focusPosition.current = focused && start && start.path === current && start.text === text && start.scrollTop === sheet.current?.scrollTop
      ? start.position : editor.current.position();
    setFocused(!focused);
  };
  /** Shows the start screen. */
  const closeLast = () => {
    opening.current += 1;
    closeDocument();
    history.replaceState(null, "", location.pathname);
    localStorage.removeItem("studio.last");
  };
  const closeTab = async (path: string) => {
    if (path === session.current?.path) {
      const next = neighbour(paths, path);
      if (next) {
        if (!(await openPost(next, undefined, true))) return;
      } else {
        if (!(await settle())) return;
        closeLast();
      }
    }
    forget([path]);
  };
  const nextImage = () => {
    setImages((queue) => queue.slice(1));
    refocus.current = true;
  };
  const run = (id: CommandId) => {
    if (id === "save") void session.current?.flush();
    else if (id === "focus") toggleFocus();
    else if (id === "reopen-tab") {
      if (recent) void openPost(recent, undefined, true);
    } else if (id === "list" || id === "preview") {
      if (expanded) setExpanded(false);
      else if (focused) toggleFocus();
      else if (id === "list") setShowList(!showList);
      else setShowPreview(!showPreview);
    }
    else if (id === "next-tab" || id === "previous-tab") {
      const next = stepTab(paths, target.current ?? current, id === "next-tab" ? 1 : -1);
      if (next) void openPost(next, undefined, true);
    } else if (id === "close-tab") {
      if (current) void closeTab(current);
    } else if (id === "format") {
      if (current) format();
    } else {
      try {
        editor.current?.run(id);
      } catch (error) {
        setNotice((error as Error).message);
      }
    }
  };
  latest.current = {
    publishing: runs.some((entry) => entry.state === "running"), run, goTo, addFiles,
    suggestions: () => ({
      snippets: library.snippets,
      links: linkTargets(posts, current, check.urls),
      images: imageTargets(library.images, current),
      commands: [
        { name: "image", label: "이미지 넣기", run: () => picker.current?.click() },
        ...SLASH.map(([id, name, label]) => ({ name, label, run: () => run(id) }))
      ]
    })
  };
  /** A link in the preview: another post opens here, everything else in the browser. */
  const follow = (href: string) => {
    if (/^https?:/.test(href)) return void window.open(href, "_blank", "noopener");
    const path = Object.entries(check.urls).find(([, url]) => url === href.replace(/#.*$/, ""))?.[0];
    if (path) void openPost(path);
    else setNotice(`Studio에서 열 수 없는 링크입니다: ${href}`);
  };
  const resolve = (choice: "mine" | "disk") => {
    const deleted = save.kind === "conflict" && save.disk === null;
    session.current?.resolve(choice).then(() => {
      if (choice === "disk" && deleted) {
        // The text was given up, so the tab goes without asking again.
        const next = current && neighbour(paths, current);
        closeLast();
        if (current) forget([current]);
        if (next) void openPost(next, undefined, true);
        loadPosts();
      }
    }, (error: Error) => setNotice(error.message));
  };
  /** These read the files, so what was just typed has to be in them. */
  const openTool = (tool: "images" | "links", path: string | null) => {
    void Promise.resolve(session.current?.flush() ?? true).then((saved) => (saved ? setDialog({ tool, post: path }) : setNotice("저장하지 못한 내용이 있어 열지 않았습니다.")));
  };
  const leaveTool = (path: string, line: number) => {
    flushSync(() => setDialog(null));
    void openPost(path, line);
  };
  const newPost = () => setDialog("new-post");
  const annotate = useCallback((line: number, label: string) => {
    editor.current?.annotate(line, inline && !focused ? label : "");
  }, [inline, focused]);
  const showGit = async () => { if (await settle()) setPanel("Git"); };
  const layout = (preview: boolean, phone = false) => {
    if (focused) toggleFocus();
    setExpanded(false);
    setShowList(true);
    setShowPreview(preview);
    setMobile(phone);
  };
  const conflict = /^<<<<<<< [^\n]*\n([\s\S]*?)^=======\r?\n([\s\S]*?)^>>>>>>> [^\n]*(?:\n|$)/m.exec(text);
  const ours = conflict?.[1]?.split(/^\|{7} /m)[0] ?? "";
  const resolveConflict = async (value: string) => {
    if (!current || !conflict) return;
    try {
      await api.keep(current, text);
      if (session.current?.path !== current || session.current.text !== text) {
        setNotice("글이 변경되었습니다. 다시 확인하세요.");
        return;
      }
      applyEdit(text.slice(0, conflict.index) + value + text.slice(conflict.index + conflict[0].length));
    } catch (error) {
      setNotice((error as Error).message);
    } finally { setPanel(null); }
  };
  const commands: Choice[] = [
    { label: "빠른 열기", detail: "Ctrl+P", run: () => setPanel("빠른 열기") },
    { label: "새 글", run: newPost },
    { label: "Git 변경 사항", run: showGit },
    { label: "단축키", run: () => setDialog("shortcuts") }
  ];
  if (current) {
    commands.push(
      { label: "편집기 목차", run: () => setPanel("목차") },
      { label: "작성 레이아웃", run: () => layout(false) },
      { label: "검토 레이아웃", run: () => layout(true) },
      { label: "모바일 검토", run: () => layout(true, true) },
      { label: "집중 모드 전환", detail: "Alt+3", run: toggleFocus },
      { label: "포맷", run: format },
      { label: "커밋 기록", run: () => setDialog({ history: "commits" }) },
      { label: "저장 기록", run: () => setDialog({ history: "saves" }) }
    );
    if (conflict) commands.push({ label: "Git 충돌 해결", run: () => setPanel("충돌 해결") });
    if (original) commands.push(
      { label: inline ? "줄 끝 커밋 정보 숨기기" : "줄 끝 커밋 정보 표시", run: () => setInline(!inline) },
      { label: "현재 줄 또는 선택 영역의 커밋 기록", run: async () => {
        const range = editor.current?.headRange(original.source);
        if (!range) return setNotice("커밋되지 않은 변경을 포함한 줄입니다.");
        setLineLog("불러오는 중…");
        setPanel("줄 기록");
        try { setLineLog((await api.lines(current, range)).log || "이력이 없습니다."); }
        catch (error) { setLineLog((error as Error).message); }
      } },
      { label: "HEAD와 비교", run: () => setPanel("HEAD 비교") },
      { label: showChanges ? "Git 변경 표시 숨기기" : "Git 변경 표시 켜기", run: () => setShowChanges(!showChanges) }
    );
    if (changes.length) commands.push(
      { label: "다음 변경", run: () => goTo(changes.find(n => n > line) ?? changes[0]!) },
      { label: "이전 변경", run: () => goTo(changes.findLast(n => n < line) ?? changes.at(-1)!) }
    );
  }
  const choices: Choice[] = panel === "빠른 열기" ? posts.map(post => ({
    label: post.title, detail: post.path, run: () => void openPost(post.path, undefined, true)
  })) : panel === "목차" ? headings.map(h => ({
    label: h.text, detail: String(h.line), run: () => { setExpanded(false); goTo(h.line); }
  })) : panel === "탭 작업" ? [
    { label: pinned.includes(tabTarget) ? "탭 고정 해제" : "탭 고정", run: () => setPinned(pinned.includes(tabTarget) ? pinned.filter(p => p !== tabTarget) : [...pinned, tabTarget]) },
    { label: "파일 경로 복사", run: () => void navigator.clipboard.writeText(tabTarget).catch(() => setNotice("복사할 수 없습니다.")) },
    { label: "탭 닫기", run: () => void closeTab(tabTarget) },
    { label: "오른쪽 탭 닫기", run: async () => {
      if (await openPost(tabTarget)) forget(paths.slice(paths.indexOf(tabTarget) + 1).filter(p => !pinned.includes(p)));
    } }
  ] : commands;
  const switchBlog = () => {
    void Promise.resolve(session.current?.flush() ?? true).then((saved) => (saved ? onSwitch() : setNotice("저장하지 못한 내용이 있습니다.")));
  };

  return (
    <div className="workbench" data-list={showList} data-focus={focused}>
      {showList && <PostList
        posts={posts} current={current} issues={check.issues} blog={initial.project?.name ?? ""}
        runs={runs} onRun={setShown}
        menu={[{ label: "명령 팔레트", keys: "Ctrl+Shift+P", run: () => setPanel("명령 팔레트") }, { label: "Git 변경 사항", run: showGit }, { label: "이미지 관리", run: () => openTool("images", null) }, { label: "외부 링크 확인", run: () => openTool("links", null) }, { label: "단축키", run: () => setDialog("shortcuts") }, { label: "다른 블로그 열기", run: switchBlog }]}
        onOpen={(path) => void openPost(path)} onNew={newPost} onCollapse={() => setShowList(false)}
      />}
      <main className="main">
        {openTabs.length > 0 && <Tabs dirty={save.kind !== "saved"} onNew={newPost}
          onMenu={path => { setTabTarget(path); setPanel("탭 작업"); }}
          onMove={(from, to) => {
            if (!paths.includes(from) || pinned.includes(from) !== pinned.includes(to)) return;
            const order = paths.filter(p => p !== from);
            order.splice(paths.indexOf(to), 0, from);
            setTabs([...order, ...tabs.filter(p => !paths.includes(p))]);
          }} posts={openTabs} current={current} pinned={pinned} onOpen={(path) => void openPost(path, undefined, true)} onClose={(path) => void closeTab(path)} />}
        <div className="desk" data-preview={showPreview && current !== null} data-expanded={expanded}>
          <section className="writing" aria-label="편집" inert={expanded}>
            <header className="pane-head">
              {focused && <button className="exit-focus" onClick={toggleFocus}>집중 모드 종료 <kbd>{keysOf("focus")}</kbd></button>}
              {!focused && !showList && <>
                <button className="icon-button" aria-label="글 목록 펼치기" title={`글 목록 펼치기 (${keysOf("list")})`} onClick={() => setShowList(true)}><Icon name="sidebar" /></button>
                <button className="icon-button" aria-label="새 글" title="새 글" onClick={newPost}><Icon name="plus" /></button>
              </>}
              {current && !focused && <>
                <div className="pane-title" data-scrolled={scrolled}>
                  <h1>{post?.title ?? current}</h1>
                  <span className="pane-path">{current}</span>
                  {post?.draft && <span className="tag-draft">초안</span>}
                </div>
                <div className="pane-actions">
                  <button className="icon-button" aria-label="이미지 넣기" title="이미지 넣기" onClick={() => picker.current?.click()}><Icon name="image" /></button>
                  <Menu label="더 보기" items={[
                    { label: "명령 팔레트", keys: "Ctrl+Shift+P", run: () => setPanel("명령 팔레트") },
                    { label: "편집기 목차", run: () => setPanel("목차") },
                    { label: "Git 변경 사항", run: showGit },
                    { label: "포맷", keys: keysOf("format"), run: format },
                    { label: "저장 기록", run: () => setDialog({ history: "saves" }) },
                    { label: "커밋 기록", run: () => setDialog({ history: "commits" }) },
                    { label: "이미지 관리", run: () => openTool("images", current) },
                    { label: "외부 링크 확인", run: () => openTool("links", current) },
                    { label: hideMarks ? "Markdown 기호 모두 보기" : "Markdown 기호 숨기기", run: () => setHideMarks(!hideMarks) },
                    { label: "집중 모드", keys: keysOf("focus"), run: toggleFocus },
                    { label: "미니맵 자동", selected: minimap === "auto", run: () => setMinimap("auto") },
                    { label: "미니맵 보기", selected: minimap === true, run: () => setMinimap(true) },
                    { label: "미니맵 숨기기", selected: minimap === false, run: () => setMinimap(false) },
                    { label: showSource ? "글 정보 원문 숨기기" : "글 정보 원문 보기", run: () => setShowSource(!showSource) },
                    { label: pinned.includes(current) ? "탭 고정 해제" : "탭 고정", run: () => setPinned(pinned.includes(current) ? pinned.filter((path) => path !== current) : [...pinned, current]) },
                    ...(paths.some((path) => path !== current && !pinned.includes(path)) ? [{ label: "다른 탭 모두 닫기", run: () => closeOthers(false) }] : []),
                    ...(paths.slice(paths.indexOf(current) + 1).some((path) => !pinned.includes(path)) ? [{ label: "오른쪽 탭 닫기", run: () => closeOthers(true) }] : []),
                    ...(recent ? [{ label: "최근 닫은 탭 다시 열기", keys: keysOf("reopen-tab"), run: () => void openPost(recent, undefined, true) }] : []),
                    { label: "단축키", run: () => setDialog("shortcuts") }
                  ]} />
                  <button className="icon-button" aria-label="미리보기" aria-pressed={showPreview} title={`미리보기 접고 펼치기 (${keysOf("preview")})`} onClick={() => setShowPreview(!showPreview)}><Icon name="split" /></button>
                  <button className="primary" disabled={preparing} onClick={() => void publish(current)}>{preparing ? "확인 중" : activeRun ? "발행 진행 상황" : "발행"}</button>
                </div>
              </>}
              <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(event) => {
                addFiles([...(event.target.files ?? [])]);
                event.target.value = "";
              }} />
            </header>
            {!online && <div className="banner" role="alert"><p>Studio와 연결이 끊겼습니다. 쓰던 내용은 화면에 남아 있습니다. 계속 끊겨 있으면 내용을 복사해 두고 Studio를 다시 열어 주세요.</p></div>}
            {save.kind === "conflict" && (
              <div className="banner" role="alert">
                <p>{save.disk ? "다른 프로그램이 이 글을 바꿨습니다. 어느 내용을 쓸지 고를 때까지 저장을 멈춥니다." : "이 글의 파일이 삭제됐습니다. 편집하던 내용은 화면에 남아 있습니다."}</p>
                {save.disk
                  ? <button onClick={() => setDialog("conflict")}>비교하고 고르기</button>
                  : <><button onClick={() => resolve("mine")}>파일 다시 만들기</button><button onClick={() => resolve("disk")}>글 닫기</button></>}
              </div>
            )}
            {outside !== null && save.kind !== "conflict" && <div className="banner" role="alert">
              <p>다른 프로그램이 이 글을 바꿔 바뀐 내용을 불러왔습니다.</p>
              <button onClick={() => setDialog("outside")}>바뀐 내용 보기</button>
              <button onClick={() => setOutside(null)}>확인</button>
            </div>}
            {save.kind === "error" && <div className="banner" role="alert"><p>{save.message} 내용은 화면에 남아 있으며 계속 다시 시도합니다.</p><button onClick={() => void session.current?.flush()}>지금 저장</button></div>}
            <div className="sheet-area" data-minimap={minimap} hidden={!current}>
              <div className="sheet" ref={sheet} onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 64)}>
                <div className="page">
                  {current && <InfoForm
                    key={current} text={text} library={library} posts={posts} issues={infoIssues}
                    open={showInfo} onToggle={() => setShowInfo(!showInfo)}
                    images={imageTargets(library.images, current).filter((image) => image.near).map((image) => image.name)}
                    onChange={changeInfo} onNewSeries={() => setDialog("new-series")} onWrite={() => editor.current?.view.focus()}
                  />}
                  <div className="editor" ref={host} />
                </div>
              </div>
              {current && minimap !== false && !focused && <MinimapView key={current} editor={editor} />}
            </div>
            {!current && <div className="start">
              <h2>무엇을 쓸까요?</h2>
              <p>목록에서 글을 고르거나 새로 시작하세요.</p>
              <button className="primary" onClick={newPost}>새 글 쓰기</button>
            </div>}
            {showProblems && !focused && current && <Problems ref={problems} check={check} posts={posts} current={current} onGo={go} onFormat={format} onClose={() => setShowProblems(false)} onRetry={() => void api.check().then(setCheck, (error: Error) => setNotice(error.message))} />}
            <div className="notices">
              {runs.map((run) => (
                <button key={run.id} className="run" data-state={run.state} title={run.title} onClick={() => {
                  if (run.state === "review" && run.post === current) void publish(run.post);
                  else setShown(run.id);
                }}>
                  <span>{describeRun(run)}</span><span className="run-title">{run.title}</span>
                </button>
              ))}
              <p className="notice" role="status">{notice}</p>
            </div>
            {current && <footer className="status">
              <span className="status-save" data-state={save.kind} title={savedAt ? `마지막 저장 ${savedAt}` : undefined}>
                <Icon name={save.kind === "saved" ? "check" : save.kind === "error" || save.kind === "conflict" ? "alert" : "pending"} />{SAVE_LABEL[save.kind]}
              </span>
              {conflict && <button className="tag-block" onClick={() => setPanel("충돌 해결")}>Git 충돌 해결</button>}
              <button className="problems-button" aria-pressed={showProblems} onClick={() => setShowProblems(!showProblems)}
                data-state={check.state === "failed" ? "failed" : checking ? "checking" : blocked ? "block" : warnings ? "warn" : "done"}>
                <Icon name={checking ? "pending" : mine.length || check.state === "failed" ? "alert" : "check"} />{issueLabel}
              </button>
              {!focused && <button className="branch" title="Git 변경 사항" onClick={showGit}>⑂ {original?.branch || "Git"}</button>}
              <LineCommit annotate={annotate} key={current + revision} post={current} text={text} line={line} version={runs.filter((entry) => entry.state === "done").length} onOpen={(first) => setDialog({ history: "commits", first })} />
              <span className="status-details">{stats.minutes}분 읽기 · 이미지 {stats.images} · {Math.max(1, line - stats.info)}줄 {column}열</span>
              <span className="status-letters">{stats.letters.toLocaleString("ko")}자</span>
            </footer>}
          </section>
          {showPreview && current && <>
            {!focused && <Splitter />}
            <PreviewPane
              key={current}
              post={current} text={text} online={online} headings={headings} sheet={sheet} topLine={() => editor.current?.topLine ?? 1}
              mobile={mobile} setMobile={setMobile} expanded={expanded} onExpand={() => setExpanded(!expanded)} onClose={() => {
                setExpanded(false);
                setShowPreview(false);
                refocus.current = true;
              }}
              onHeading={(heading) => goTo(heading.line)} onLink={follow}
            />
          </>}
        </div>
      </main>

      {panel === "Git" ? <GitPanel close={() => setPanel(null)} refresh={() => { setRevision(v => v + 1); loadPosts(); }}
        open={path => { setPanel(null); void openPost(path, undefined, true); }} />
        : panel === "줄 기록" ? <Dialog title="줄별 커밋 기록" onClose={() => setPanel(null)} actions={<button onClick={() => setPanel(null)}>닫기</button>}>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{lineLog}</pre>
        </Dialog> : panel === "충돌 해결" && conflict ? <Dialog title="Git 충돌 해결" onClose={() => setPanel(null)} actions={<>
          <button onClick={() => void resolveConflict(ours)}>현재 변경 유지</button>
          <button onClick={() => void resolveConflict(conflict[2]!)}>들어오는 변경 유지</button>
          <button onClick={() => void resolveConflict(ours + conflict[2]!)}>둘 다 유지</button>
          <button onClick={() => setPanel(null)}>취소</button>
        </>}>
          <p>첫 번째 충돌을 비교합니다. 모든 충돌을 해결한 뒤 Git에서 스테이징하세요.</p>
          <Comparison before={ours} after={conflict[2]!} />
        </Dialog> : panel === "HEAD 비교" ? <Dialog title="HEAD와 비교" onClose={() => setPanel(null)} actions={<button onClick={() => setPanel(null)}>닫기</button>}>
          {original && <Comparison before={original.source} after={text} />}
        </Dialog> : panel && <Palette key={panel} title={panel} items={choices} close={() => setPanel(null)} />}

      {shownRun && <PublishSheet
        key={shownRun.id} run={shownRun} onClose={() => setShown(null)} onPrepare={() => void publish(shownRun.post, true)}
        onIssue={(issue) => {
          // An open dialog would keep the focus from reaching the editor.
          flushSync(() => setShown(null));
          go(issue);
        }}
      />}
      {dialog === "new-post" && <NewPost posts={posts} onClose={() => setDialog(null)} onCreated={(path) => {
        setDialog(null);
        loadPosts();
        void openPost(path);
      }} />}
      {dialog === "new-series" && <NewSeries onClose={() => setDialog(null)} onCreated={(id) => {
        setDialog(null);
        void loadLibrary();
        changeInfo(seriesChanges(id, posts));
      }} />}
      {dialog === "close" && (
        <Dialog title="Studio를 닫을까요?" wide={false} onClose={() => setDialog(null)} actions={<>
          <button className="primary" onClick={() => setDialog(null)}>계속 열어 두기</button>
          <button onClick={closeWindow}>닫기</button>
        </>}>
          {save.kind !== "saved" && <p>저장하지 못한 내용이 있습니다. 닫으면 사라집니다.</p>}
          {latest.current.publishing && <p>발행이 끝나지 않았습니다. 지금 닫으면 여기서 멈추고, 다시 열면 이어서 할 수 있습니다.</p>}
        </Dialog>
      )}
      {dialog === "shortcuts" && <Shortcuts quoteKey={quoteKey} onQuoteKey={setQuoteKey} onClose={() => setDialog(null)} />}
      {images[0] && current && (
        <AddImage
          key={images.length} post={current} file={images[0].file} suggested={suggestImageName(current, headings, images[0].line, library.images)}
          onClose={nextImage}
          onAdded={(name, alt) => {
            editor.current?.insertImage(name, alt);
            // The next image in the queue must not suggest the same name.
            setLibrary((value) => ({ ...value, images: [...value.images, current.replace(/[^/]*$/, name)] }));
            nextImage();
          }}
        />
      )}
      {typeof dialog === "object" && dialog && "history" in dialog && current && <History kind={dialog.history} first={dialog.first} path={current} text={text} onRestore={restore} onClose={() => setDialog(null)} />}
      {dialog === "conflict" && save.kind === "conflict" && save.disk && (
        <Dialog title="어느 내용을 쓸까요?" onClose={() => setDialog(null)} actions={<>
          <button className="primary" onClick={() => resolve("mine")}>내 내용 쓰기</button>
          <button onClick={() => resolve("disk")}>파일의 내용 쓰기</button>
          <button onClick={() => setDialog(null)}>나중에</button>
        </>}>
          <p>빨간 줄은 파일에만, 초록 줄은 내 화면에만 있습니다. 고르지 않은 쪽은 저장 기록에 남습니다.</p>
          <Comparison before={save.disk.source} after={text} />
        </Dialog>
      )}
      {dialog === "outside" && outside !== null && (
        <Dialog title="다른 프로그램이 바꾼 내용" onClose={() => setDialog(null)} actions={<>
          <button className="primary" onClick={() => {
            setOutside(null);
            setDialog(null);
          }}>바뀐 내용 쓰기</button>
          <button onClick={() => {
            restore(outside);
            setOutside(null);
          }}>바뀌기 전으로 되돌리기</button>
          <button onClick={() => setDialog(null)}>나중에</button>
        </>}>
          <p>빨간 줄은 바뀌기 전, 초록 줄은 지금 글에만 있습니다. 되돌려도 지금 글은 저장 기록에 남습니다.</p>
          <Comparison before={outside} after={text} />
        </Dialog>
      )}
      {typeof dialog === "object" && dialog && "tool" in dialog && (dialog.tool === "images"
        ? <ImagesDialog posts={posts} post={dialog.post} onOpen={leaveTool} onNotice={setNotice} onClose={() => setDialog(null)} />
        : <LinksDialog posts={posts} post={dialog.post} onOpen={leaveTool} onClose={() => setDialog(null)} />)}
      {typeof dialog === "object" && dialog && "formatted" in dialog && (
        <Dialog title="포맷 적용" onClose={() => setDialog(null)} actions={<>
          <button className="primary" disabled={text !== dialog.before} onClick={() => applyEdit(dialog.formatted)}>적용</button>
          <button onClick={() => setDialog(null)}>취소</button>
        </>}>
          {text !== dialog.before && <p role="alert">글이 변경되었습니다. 닫고 다시 포맷을 확인하세요.</p>}
          <FormatChanges before={dialog.before} after={dialog.formatted} />
        </Dialog>
      )}
    </div>
  );
}

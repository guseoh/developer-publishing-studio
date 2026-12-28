import { type CSSProperties, type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Issue, Library, PostSummary, StudioState } from "../shared/types.ts";
import { api, listen } from "./api.ts";
import { Comparison, Dialog, History } from "./Dialogs.tsx";
import type { Suggestions } from "./assist.ts";
import { DocumentSession, type SaveState } from "./document-session.ts";
import { MarkdownEditor } from "./editor.ts";
import { AddImage, NewPost, NewSeries, Shortcuts } from "./Forms.tsx";
import { setField } from "../shared/frontmatter.ts";
import { findHeadings } from "./headings.ts";
import { type Change, InfoForm, seriesChanges } from "./InfoForm.tsx";
import { imageTargets, linkTargets, suggestImageName } from "./names.ts";
import { PostList } from "./PostList.tsx";
import { PreviewPane } from "./PreviewPane.tsx";
import { Problems } from "./Problems.tsx";
import { describeRun, PublishSheet } from "./Publish.tsx";
import { type CommandId, findShortcut } from "./shortcuts.ts";

const SAVE_LABEL: Record<SaveState["kind"], string> = { saved: "저장됨", dirty: "입력 중", saving: "저장 중", conflict: "저장 멈춤", error: "저장하지 못함" };

function useStored<T extends string | number | boolean>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "") as T;
    } catch {
      return initial;
    }
  });
  return [value, (next) => {
    setValue(next);
    localStorage.setItem(key, JSON.stringify(next));
  }];
}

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
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [check, setCheck] = useState(initial.check);
  const [preview, setPreview] = useState(initial.preview);
  const [runs, setRuns] = useState(initial.publish);
  /** The run whose sheet is open. */
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [online, setOnline] = useState(true);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"history" | "conflict" | "new-post" | "new-series" | "shortcuts" | { formatted: string } | null>(null);
  const [showList, setShowList] = useStored<boolean>("studio.list", true);
  const [showPreview, setShowPreview] = useStored<boolean>("studio.preview", true);
  const [showProblems, setShowProblems] = useStored<boolean>("studio.problems", false);
  const [showInfo, setShowInfo] = useStored<boolean>("studio.info", false);
  const [quoteKey, setQuoteKey] = useStored<boolean>("studio.quoteKey", true);
  const [library, setLibrary] = useState(NO_LIBRARY);
  /** Images waiting for a name and a description, one dialog at a time. */
  const [images, setImages] = useState<{ file: File; line: number }[]>([]);
  const [share, setShare] = useStored<number>("studio.split", 50);

  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<MarkdownEditor | null>(null);
  const session = useRef<DocumentSession | null>(null);
  const opening = useRef(0);
  const pendingLine = useRef<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** Return to the text once the open dialog is gone. */
  const refocus = useRef(false);
  /** The latest values, for callbacks the editor keeps for as long as a post is open. */
  const latest = useRef<{ run: (id: CommandId) => void; suggestions: () => Suggestions; addFiles: (files: File[]) => void }>(null!);

  const loadPosts = useCallback(() => {
    api.posts().then(setPosts, (error: Error) => setNotice(error.message));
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
    setText("");
    setImages([]);
    setSave({ kind: "saved" });
  }, []);

  const openPost = useCallback(async (path: string, line?: number) => {
    if (session.current?.path === path) {
      if (line) editor.current?.goToLine(line);
      return;
    }
    const ticket = (opening.current += 1);
    // Never leave a post whose text is not on disk yet.
    if (session.current && !(await session.current.flush())) {
      if (session.current.state.kind === "conflict") setDialog("conflict");
      else setNotice("저장하지 못한 내용이 있어 다른 글로 이동하지 않았습니다.");
      return;
    }
    try {
      const document = await api.read(path);
      if (ticket !== opening.current || !host.current) return;
      closeDocument();
      setNotice("");
      const next = new DocumentSession(document, api, {
        onState: setSave,
        onReplace: (source) => {
          editor.current?.replace(source);
          setText(source);
        },
        isComposing: () => editor.current?.composing ?? false
      });
      session.current = next;
      editor.current = new MarkdownEditor(host.current, document.source, {
        onEdit: (value) => {
          next.edit(value);
          setText(value);
        },
        onFiles: (files) => latest.current.addFiles(files),
        suggestions: () => latest.current.suggestions()
      });
      setCurrent(path);
      setText(document.source);
      pendingLine.current = line ?? null;
      history.replaceState(null, "", `#${encodeURIComponent(path)}`);
    } catch (error) {
      setNotice(error instanceof Error && error.message !== "conflict" ? error.message : `글을 찾을 수 없습니다: ${path}`);
    }
  }, [closeDocument]);

  // The effects below subscribe once and read the latest state through refs.
  useEffect(() => {
    const seen = { check: initial.revision, preview: initial.revision, publish: initial.revision };
    const stop = listen((event) => {
      if (event.type in seen) seen[event.type as keyof typeof seen] = event.revision;
      if (event.type === "check") setCheck(event.check);
      if (event.type === "preview") {
        setPreview(event.preview);
        // Astro writes the list of front matter entries when it starts.
        if (event.preview.state === "running") void loadLibrary();
      }
      if (event.type === "publish") setRuns(event.runs);
      if (event.type === "library") void loadLibrary();
      if (event.type === "project") api.state().then(onReload, () => undefined);
      if (event.type === "file") {
        loadPosts();
        if (event.path === session.current?.path) session.current.external(event.hash);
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
        if (state.revision >= seen.preview) setPreview(state.preview);
        if (state.revision >= seen.publish) setRuns(state.publish);
      }, (error: Error) => setNotice(error.message));
    }, () => setOnline(false));
    const first = pathFromHash();
    if (first) void openPost(first);
    return () => {
      stop();
      session.current?.dispose();
      editor.current?.destroy();
      session.current = null;
      editor.current = null;
    };
  }, [loadLibrary, loadPosts, onReload, openPost]);

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (!session.current?.hasUnsavedText) return;
      void session.current.flush();
      event.preventDefault();
    };
    const keys = (event: globalThis.KeyboardEvent) => {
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

  const mine = useMemo(() => check.issues.filter((issue) => issue.file === current), [check.issues, current]);
  useEffect(() => {
    // Line numbers only match once the checked text is the text on screen.
    if (save.kind === "saved") editor.current?.showIssues(mine);
  }, [mine, save.kind]);
  useEffect(() => {
    if (current && pendingLine.current) editor.current?.goToLine(pendingLine.current);
    pendingLine.current = null;
  }, [current]);
  useEffect(() => {
    if (save.kind !== "conflict") setDialog((value) => (value === "conflict" ? null : value));
  }, [save.kind]);

  const covered = dialog !== null || images.length > 0 || shown !== null;
  useEffect(() => {
    if (covered || !editor.current) return;
    if (refocus.current || document.activeElement === editor.current.view.contentDOM) editor.current.focus();
    refocus.current = false;
  }, [covered]);

  const headings = useMemo(() => findHeadings(text), [text]);
  const post = posts.find((entry) => entry.path === current);
  const invalidInfo = mine.some((issue) => issue.rule === "frontmatter" && issue.severity === "block");
  const staleReason = !current ? null
    : save.kind === "conflict" || save.kind === "error" ? "저장되지 않은 내용이 있어 미리보기가 최신이 아닙니다."
    : invalidInfo ? "글 정보에 오류가 있어 미리보기가 최신이 아닙니다. 문제를 고치면 다시 갱신됩니다." : null;
  const freshness = staleReason ? "stale" : save.kind === "saved" ? "fresh" : "pending";
  const blocked = mine.filter((issue) => issue.severity === "block").length;

  const go = (issue: Issue) => {
    if (posts.some((entry) => entry.path === issue.file)) void openPost(issue.file, issue.line);
  };
  const applyEdit = (source: string) => {
    editor.current?.replace(source, { edit: true });
    setDialog(null);
    refocus.current = true;
  };
  const format = () => {
    api.format(editor.current?.text ?? text).then(({ source }) => {
      if (source === text) setNotice("이미 포맷이 맞습니다.");
      else setDialog({ formatted: source });
    }, (error: Error) => setNotice(error.message));
  };
  /** Opens what is going on with this post, or starts with checking it. */
  const publish = async (path: string, again = false) => {
    const known = runs.find((entry) => entry.post === path);
    const stale = known?.state === "done" || (known?.state === "failed" && !known.pull && known.retry?.includes("prepare"));
    if (known && !stale && !again) return setShown(known.id);
    if (session.current?.path === path && !(await session.current.flush())) {
      setShown(null);
      return setNotice("저장하지 못한 내용이 있어 발행을 시작하지 않았습니다.");
    }
    api.publish(path).then((run) => {
      setRuns((list) => (list.some((entry) => entry.id === run.id) ? list : [...list, run]));
      setShown(run.id);
    }, (error: Error) => {
      setShown(null);
      setNotice(error.message);
    });
  };
  const sheet = runs.find((run) => run.id === shown);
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
  const nextImage = () => {
    setImages((queue) => queue.slice(1));
    refocus.current = true;
  };
  const run = (id: CommandId) => {
    if (id === "save") void session.current?.flush();
    else if (id === "list") setShowList(!showList);
    else if (id === "preview") setShowPreview(!showPreview);
    else if (id === "format") {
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
    run, addFiles,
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
  const resolve = (choice: "mine" | "disk") => {
    const deleted = save.kind === "conflict" && save.disk === null;
    session.current?.resolve(choice).then(() => {
      if (choice === "disk" && deleted) {
        closeDocument();
        loadPosts();
      }
    }, (error: Error) => setNotice(error.message));
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const area = event.currentTarget.parentElement?.getBoundingClientRect();
    if (area) setShare(Math.round(Math.min(75, Math.max(25, ((event.clientX - area.left) / area.width) * 100))));
  };
  const nudge = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -2 : event.key === "ArrowRight" ? 2 : 0;
    if (!step) return;
    event.preventDefault();
    setShare(Math.min(75, Math.max(25, share + step)));
  };

  return (
    <div className="workbench" data-list={showList} style={{ "--split": `${share}%` } as CSSProperties}>
      {showList && <PostList posts={posts} current={current} issues={check.issues} onOpen={(path) => void openPost(path)} onNew={() => setDialog("new-post")} />}
      <main className="desk" data-preview={showPreview && current !== null}>
        <section className="writing" aria-label="편집">
          <header className="pane-head" hidden={!current}>
            <h1>{post?.title ?? current}</h1>
            {post?.draft && <span className="tag-draft">초안</span>}
            <div className="pane-actions">
              <button onClick={() => picker.current?.click()}>이미지 넣기</button>
              <button aria-expanded={showInfo} onClick={() => setShowInfo(!showInfo)}>글 정보</button>
              <button className="primary" onClick={() => void (current && publish(current))}>발행</button>
            </div>
            <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(event) => {
              addFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }} />
          </header>
          {save.kind === "conflict" && (
            <div className="banner" role="alert">
              <p>{save.disk ? "다른 프로그램이 이 글을 바꿨습니다. 어느 내용을 쓸지 고를 때까지 저장을 멈춥니다." : "이 글의 파일이 삭제됐습니다. 편집하던 내용은 화면에 남아 있습니다."}</p>
              {save.disk
                ? <button onClick={() => setDialog("conflict")}>비교하고 고르기</button>
                : <><button onClick={() => resolve("mine")}>파일 다시 만들기</button><button onClick={() => resolve("disk")}>글 닫기</button></>}
            </div>
          )}
          {save.kind === "error" && <div className="banner" role="alert"><p>{save.message} 내용은 화면에 남아 있으며 계속 다시 시도합니다.</p><button onClick={() => void session.current?.flush()}>지금 저장</button></div>}
          {showInfo && current && <InfoForm
            key={current} text={text} library={library} posts={posts} images={imageTargets(library.images, current).filter((image) => image.near).map((image) => image.name)}
            onChange={changeInfo} onNewSeries={() => setDialog("new-series")}
          />}
          <div className="editor" ref={host} />
          {!current && <div className="start"><p>왼쪽에서 글을 고르면 편집과 미리보기가 함께 열립니다.</p></div>}
        </section>
        {showPreview && current && <>
          <div
            className="seam" data-state={freshness} role="separator" aria-orientation="vertical" aria-label="편집과 미리보기 폭"
            aria-valuenow={share} aria-valuemin={25} aria-valuemax={75} tabIndex={0}
            title={staleReason ?? (freshness === "fresh" ? "미리보기가 최신입니다" : "저장하면 미리보기에 반영됩니다")}
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={drag} onKeyDown={nudge}
          />
          <PreviewPane
            post={current} status={preview} url={check.urls[current]} headings={headings} staleReason={staleReason}
            onRetry={() => void api.preview().then(setPreview, (error: Error) => setNotice(error.message))}
            onHeading={(heading) => editor.current?.goToLine(heading.line)}
          />
        </>}
      </main>
      {showProblems && <Problems check={check} current={current} onGo={go} onFormat={format} onRetry={() => void api.check().then(setCheck, (error: Error) => setNotice(error.message))} />}
      <footer className="status">
        <button aria-pressed={showList} onClick={() => setShowList(!showList)}>글 목록</button>
        <button aria-pressed={showPreview} onClick={() => setShowPreview(!showPreview)}>미리보기</button>
        <button aria-pressed={showProblems} onClick={() => setShowProblems(!showProblems)} data-alert={blocked > 0 || check.state === "failed"}>
          {check.state === "failed" ? "검사 실패" : `문제 ${mine.length}`}
        </button>
        {current && <button onClick={() => setDialog("history")}>기록</button>}
        {current && <button onClick={format}>포맷</button>}
        <button onClick={() => setDialog("shortcuts")}>단축키</button>
        <span className="status-notice" role="status">{online ? notice : "Studio와 연결이 끊겼습니다. 터미널에서 실행 중인지 확인해 주세요."}</span>
        {runs.map((run) => (
          <button key={run.id} className="status-publish" data-state={run.state} title={run.title} onClick={() => setShown(run.id)}>
            {describeRun(run)}{runs.length > 1 && ` (${run.title})`}
          </button>
        ))}
        {current && <span className="status-save" data-state={save.kind}>{SAVE_LABEL[save.kind]}</span>}
        <button onClick={() => {
          void Promise.resolve(session.current?.flush() ?? true).then((saved) => (saved ? onSwitch() : setNotice("저장하지 못한 내용이 있습니다.")));
        }}>{initial.project?.name}</button>
      </footer>

      {sheet && <PublishSheet
        key={sheet.id} run={sheet} onClose={() => setShown(null)} onPrepare={() => void publish(sheet.post, true)}
        onIssue={(issue) => {
          // An open dialog would keep the focus from reaching the editor.
          flushSync(() => setShown(null));
          go(issue);
        }}
      />}
      {dialog === "new-post" && <NewPost posts={posts} onClose={() => setDialog(null)} onCreated={(path) => {
        setDialog(null);
        setShowInfo(true);
        loadPosts();
        void openPost(path);
      }} />}
      {dialog === "new-series" && <NewSeries onClose={() => setDialog(null)} onCreated={(id) => {
        setDialog(null);
        void loadLibrary();
        changeInfo(seriesChanges(id, posts));
      }} />}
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
      {dialog === "history" && current && <History path={current} text={text} onRestore={applyEdit} onClose={() => setDialog(null)} />}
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
      {typeof dialog === "object" && dialog && (
        <Dialog title="포맷 적용" onClose={() => setDialog(null)} actions={<>
          <button className="primary" onClick={() => applyEdit(dialog.formatted)}>적용</button>
          <button onClick={() => setDialog(null)}>취소</button>
        </>}>
          <Comparison before={text} after={dialog.formatted} />
        </Dialog>
      )}
    </div>
  );
}

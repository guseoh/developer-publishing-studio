import { useEffect, useMemo, useState } from "react";
import type { PostSummary } from "../shared/types.ts";
import { api } from "./api.ts";
import { Dialog } from "./Dialogs.tsx";
import { toFileName, toSlug } from "./names.ts";
import { keyName, SHORTCUTS } from "./shortcuts.ts";

/** Runs a request once at a time and keeps its error for the dialog. */
function useSubmit(task: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = () => {
    if (busy) return;
    setBusy(true);
    setError("");
    task().catch((reason: Error) => setError(reason.message)).finally(() => setBusy(false));
  };
  return { busy, error: error && <p className="setup-error" role="alert">{error}</p>, submit };
}

export function NewPost({ posts, onCreated, onClose }: { posts: PostSummary[]; onCreated: (path: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [path, setPath] = useState("");
  const [category, setCategory] = useState("");
  const folders = useMemo(() => [...new Set(posts.map((post) => post.path.slice(0, post.path.lastIndexOf("/") + 1)))].filter((entry) => /^[a-z0-9/-]+$/.test(entry)).sort(), [posts]);
  const categories = useMemo(() => [...new Set(posts.map((post) => post.category).filter(Boolean))].sort(), [posts]);
  const { busy, error, submit } = useSubmit(async () => onCreated((await api.create(path, title, category)).path));
  return (
    <Dialog title="새 글" onClose={onClose} onSubmit={submit} actions={<>
      <button className="primary" type="submit" disabled={busy || !title.trim() || !path.trim()}>초안 만들기</button>
      <button type="button" onClick={onClose}>취소</button>
    </>}>
      {error}
      <label>제목<input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} autoComplete="off" /></label>
      <label>폴더/파일 이름
        <input className="mono" value={path} onChange={(event) => setPath(event.target.value)} list="new-post-folders" placeholder="jpa/fetch-join" autoComplete="off" spellCheck={false} />
        <span className="hint">{path.trim() ? `주소: /blog/${path.trim().replace(/\.md$/, "")}/` : "영문 소문자, 숫자, 하이픈(-)만 씁니다. 글 주소가 되므로 발행한 뒤에는 바꾸지 않습니다."}</span>
      </label>
      <datalist id="new-post-folders">{folders.map((entry) => <option key={entry} value={entry} />)}</datalist>
      <label>카테고리<input value={category} onChange={(event) => setCategory(event.target.value)} list="new-post-categories" placeholder="비워 두면 같은 폴더의 글과 맞춥니다" autoComplete="off" /></label>
      <datalist id="new-post-categories">{categories.map((entry) => <option key={entry} value={entry} />)}</datalist>
    </Dialog>
  );
}

export function NewSeries({ onCreated, onClose }: { onCreated: (id: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const address = id ?? toSlug(title);
  const { busy, error, submit } = useSubmit(async () => onCreated((await api.addSeries({ id: address, title, description })).id));
  return (
    <Dialog title="새 시리즈" onClose={onClose} onSubmit={submit} actions={<>
      <button className="primary" type="submit" disabled={busy || !title.trim() || !address || !description.trim()}>시리즈 만들기</button>
      <button type="button" onClick={onClose}>취소</button>
    </>}>
      {error}
      <label>제목<input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} autoComplete="off" /></label>
      <label>설명<input value={description} onChange={(event) => setDescription(event.target.value)} autoComplete="off" /></label>
      <label>주소<input className="mono" value={address} onChange={(event) => setId(event.target.value)} autoComplete="off" spellCheck={false} />
        <span className="hint">블로그의 시리즈 파일에 추가합니다. 발행할 때 글과 함께 올려야 합니다.</span></label>
    </Dialog>
  );
}

const LARGE = 1024 * 1024;

export function AddImage({ post, file, suggested, onAdded, onClose }: { post: string; file: File; suggested: string; onAdded: (name: string, alt: string) => void; onClose: () => void }) {
  const [name, setName] = useState(suggested);
  const [alt, setAlt] = useState("");
  const [picture, setPicture] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPicture(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const { busy, error, submit } = useSubmit(async () => onAdded((await api.addImage(post, toFileName(name), file)).name, alt.trim()));
  return (
    <Dialog title="이미지 넣기" onClose={onClose} onSubmit={submit} actions={<>
      <button className="primary" type="submit" disabled={busy || !toFileName(name) || !alt.trim()}>저장하고 넣기</button>
      <button type="button" onClick={onClose}>취소</button>
    </>}>
      {error}
      {picture && <img className="picture" src={picture} alt="넣을 이미지" />}
      {file.size > LARGE && <p className="setup-note">원본이 {(file.size / LARGE).toFixed(1)}MB입니다. 저장소에 그대로 남으므로 줄여서 넣는 것이 좋습니다.</p>}
      <label>설명<input autoFocus value={alt} onChange={(event) => setAlt(event.target.value)} autoComplete="off" />
        <span className="hint">이미지를 볼 수 없는 독자에게 읽어 주는 내용입니다.</span></label>
      <label>파일 이름<input className="mono" value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" spellCheck={false} />
        <span className="hint">{toFileName(name) === name ? "글과 같은 폴더에 저장합니다. 확장자는 자동으로 붙습니다." : `${toFileName(name) || "이름"}으로 저장합니다.`}</span></label>
    </Dialog>
  );
}

export function Shortcuts({ quoteKey, onQuoteKey, onClose }: { quoteKey: boolean; onQuoteKey: (value: boolean) => void; onClose: () => void }) {
  return (
    <Dialog title="단축키" onClose={onClose} actions={<button type="button" onClick={onClose}>닫기</button>}>
      <dl className="keys">
        {SHORTCUTS.map((entry) => <div key={entry.label}><dt>{entry.label}</dt><dd><kbd>{keyName(entry)}</kbd></dd></div>)}
        <div><dt>스니펫과 모든 편집 명령</dt><dd><kbd>/</kbd></dd></div>
        <div><dt>다른 글로 가는 링크</dt><dd><kbd>[[</kbd></dd></div>
        <div><dt>글 폴더의 이미지</dt><dd><kbd>![[</kbd></dd></div>
      </dl>
      <label className="check"><input type="checkbox" checked={quoteKey} onChange={(event) => onQuoteKey(event.target.checked)} />Ctrl+X를 잘라내기 대신 인용에 쓰기</label>
    </Dialog>
  );
}

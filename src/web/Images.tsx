import { type ReactNode, useEffect, useState } from "react";
import type { ImageInfo, ImageList, PostSummary, RenamePlan } from "../shared/types.ts";
import { api } from "./api.ts";
import { Comparison, Dialog } from "./Dialogs.tsx";
import { findHeadings } from "./headings.ts";
import { suggestImageName, toFileName } from "./names.ts";

type View = "post" | "all" | "unused" | "trash";
type Props = {
  posts: PostSummary[];
  /** Start with the images of the open post, or with the whole blog when null. */
  post: string | null;
  onOpen: (post: string, line: number) => void;
  onNotice: (text: string) => void;
  onClose: () => void;
};

const day = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`);
const split = (path: string) => [path.slice(0, path.lastIndexOf("/") + 1), path.slice(path.lastIndexOf("/") + 1)] as const;

export function ImagesDialog({ posts, post, onOpen, onNotice, onClose }: Props) {
  const [list, setList] = useState<ImageList | null>(null);
  const [view, setView] = useState<View>(post ? "post" : "all");
  const [renaming, setRenaming] = useState<ImageInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = (request: Promise<ImageList>) => {
    setBusy(true);
    setError("");
    request.then(setList, (reason: Error) => setError(reason.message)).finally(() => setBusy(false));
  };
  useEffect(() => load(api.images()), []);

  if (renaming && list) {
    return <RenameImage image={renaming} images={list.images.map((entry) => entry.path)} posts={posts} onClose={() => setRenaming(null)} onRenamed={(plan) => {
      setRenaming(null);
      load(api.images());
      const published = plan.posts.filter(({ path }) => posts.some((entry) => entry.path === path && !entry.draft));
      onNotice(`이름을 바꿨습니다.${published.length ? " 이 이미지를 쓰는 글을 하나 발행하면 사이트의 모든 글에 반영됩니다." : ""}`);
    }} />;
  }

  const images = list?.images ?? [];
  const unused = images.filter((image) => image.uses.length === 0);
  const mine = images.filter((image) => image.uses.some((use) => use.post === post));
  const shown = view === "post" ? mine : view === "unused" ? unused : images;
  const views: [View, string][] = [...(post ? [["post", `이 글 ${mine.length}`] as [View, string]] : []), ["all", `전체 ${images.length}`], ["unused", `안 쓰는 이미지 ${unused.length}`], ["trash", `휴지통 ${list?.trash.length ?? 0}`]];
  const title = (path: string) => posts.find((entry) => entry.path === path)?.title ?? path;
  const row = (key: string, path: string, picture: ReactNode, detail: ReactNode, actions: ReactNode) => (
    <li key={key}>{picture}<div className="asset-text"><p className="asset-name"><span>{split(path)[0]}</span>{split(path)[1]}</p>{detail}</div>{actions}</li>
  );

  return (
    <Dialog title="이미지 관리" onClose={onClose} actions={<button onClick={onClose}>닫기</button>}>
      <div className="asset-tools">
        <div className="choice" role="group" aria-label="보기">
          {views.map(([id, label]) => <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
        </div>
        {view === "unused" && unused.length > 1 && <button disabled={busy} onClick={() => load(api.discardImages(unused.map((image) => image.path)))}>모두 휴지통으로</button>}
      </div>
      {error && <p className="setup-error" role="alert">{error}</p>}
      {view === "unused" && unused.length > 0 && <p className="hint">어느 글에서도 쓰지 않는 이미지입니다. 휴지통으로 옮겨도 다시 되돌릴 수 있습니다.</p>}
      {list && view !== "trash" && shown.length === 0 && <p className="empty">{view === "post" ? "이 글에는 이미지가 없습니다." : view === "unused" ? "안 쓰는 이미지가 없습니다." : "이미지가 없습니다."}</p>}
      {list && view === "trash" && list.trash.length === 0 && <p className="empty">휴지통이 비어 있습니다.</p>}
      <ul className="assets" aria-label="이미지">
        {list && view !== "trash" && shown.map((image) => row(image.path, image.path,
          <img src={api.imageUrl(image.path)} alt="" loading="lazy" />,
          <p className="asset-uses"><span>{size(image.size)}</span>{image.uses.length === 0 && <span>안 씀</span>}{places(image.uses).map((use) => <button key={use.post} onClick={() => onOpen(use.post, use.line)}>{title(use.post)}</button>)}</p>,
          image.uses.length ? <button disabled={busy} onClick={() => setRenaming(image)}>이름 바꾸기</button>
            : <button disabled={busy} onClick={() => load(api.discardImages([image.path]))}>휴지통으로</button>))}
        {list && view === "trash" && list.trash.map((item) => row(item.id, item.path, null,
          <p className="asset-uses"><span>{size(item.size)}</span><span>{day.format(new Date(item.deletedAt))}에 옮김</span></p>,
          <button disabled={busy} onClick={() => load(api.restoreImage(item.id))}>되돌리기</button>))}
      </ul>
    </Dialog>
  );
}

/** One place per post: the first. */
export const places = <T extends { post: string }>(uses: T[]): T[] => uses.filter((use, index) => uses.findIndex((other) => other.post === use.post) === index);

function RenameImage({ image, images, posts, onRenamed, onClose }: { image: ImageInfo; images: string[]; posts: PostSummary[]; onRenamed: (plan: RenamePlan) => void; onClose: () => void }) {
  const [folder, file] = split(image.path);
  const extension = file.slice(file.lastIndexOf("."));
  const [name, setName] = useState<string | null>(null);
  const [plan, setPlan] = useState<RenamePlan | null>(null);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const clean = toFileName(name ?? "");

  useEffect(() => {
    // The same suggestion as for a new image: the post and the heading above it.
    const use = image.uses.find((entry) => split(entry.post)[0] === folder) ?? image.uses[0];
    if (!use) return setName("");
    api.read(use.post).then(({ source }) => setName((value) => value ?? suggestImageName(use.post, findHeadings(source), use.line, images.filter((entry) => entry !== image.path))), () => setName((value) => value ?? ""));
  }, [image.path]);

  const send = <T,>(request: Promise<T>, after: (value: T) => void) => {
    setBusy(true);
    setError("");
    request.then(after, (reason: Error) => setError(reason.message)).finally(() => setBusy(false));
  };
  const submit = () => {
    if (busy) return;
    if (!plan) return send(api.planRename(image.path, clean), (value) => {
      setSelected(0);
      setPlan(value);
    });
    send(api.renameImage(image.path, clean, Object.fromEntries(plan.posts.map((post) => [post.path, post.hash]))), () => onRenamed(plan));
  };
  const post = plan?.posts[selected];

  return (
    <Dialog key={plan ? "plan" : "name"} title="이미지 이름 바꾸기" wide={plan !== null} onClose={onClose} onSubmit={submit} actions={<>
      <button className="primary" type="submit" disabled={busy || !clean}>{plan ? "이름 바꾸기" : "바뀔 내용 보기"}</button>
      <button type="button" onClick={plan ? () => {
        setPlan(null);
        setError("");
      } : onClose}>뒤로</button>
    </>}>
      {error && <p className="setup-error" role="alert">{error}</p>}
      {!plan && <>
        <img className="picture" src={api.imageUrl(image.path)} alt="이름을 바꿀 이미지" />
        <label>새 파일 이름<input autoFocus className="mono" value={name ?? ""} onChange={(event) => setName(event.target.value)} autoComplete="off" spellCheck={false} />
          <span className="hint">바뀐 이름: {clean || "이름"}{extension}. 폴더는 그대로입니다.</span></label>
      </>}
      {plan && <>
        <p className="rename-names mono"><span>{plan.from}</span><span>{plan.to}</span></p>
        <p>글 {plan.posts.length}개의 이미지 주소를 함께 바꿉니다. 바꾸기 전 글은 저장 기록에 남습니다.</p>
        {plan.posts.length > 1 && <div className="choice" role="group" aria-label="바뀌는 글">
          {plan.posts.map(({ path }, index) => <button type="button" key={path} aria-pressed={index === selected} onClick={() => setSelected(index)}>{posts.find((entry) => entry.path === path)?.title ?? path}</button>)}
        </div>}
        {post && <Comparison before={post.before} after={post.after} />}
      </>}
    </Dialog>
  );
}

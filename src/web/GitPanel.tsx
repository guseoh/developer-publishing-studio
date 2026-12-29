import { useEffect, useState } from "react";
import { api, type GitStatus } from "./api.ts";
import { Dialog } from "./Dialogs.tsx";

const labels = { commit: "커밋", push: "푸시", pull: "풀", switch: "브랜치 전환", create: "브랜치 생성" };
type Operation = keyof typeof labels;

export function GitPanel({ close, open, refresh }: {
  close: () => void; open: (path: string) => void; refresh: () => void;
}) {
  const [repo, setRepo] = useState<GitStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [branch, setBranch] = useState("");
  const [confirm, setConfirm] = useState<Operation>();
  const [selected, setSelected] = useState("");
  const [diff, setDiff] = useState("");

  async function run(action: string, value = "") {
    setBusy(true);
    setError("");
    setConfirm(undefined);
    try {
      const result = await api.git(action, value, repo?.version);
      if (result.diff !== undefined) {
        setSelected(value);
        setDiff(result.diff);
      } else {
        setRepo(result);
        setSelected("");
        setDiff("");
        if (action === "commit") setMessage("");
        if (action === "create" || action === "switch") setBranch("");
        if (action !== "status") refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }
  useEffect(() => { void run("status"); }, []);
  const staged = repo?.files.filter(f => !f.conflict && !" ?".includes(f.state[0]!)) ?? [];
  const changed = repo?.files.filter(f => f.conflict || f.state[1] !== " ") ?? [];
  const existing = repo?.branches?.includes(branch);
  const target = confirm === "commit" ? message : confirm === "switch" || confirm === "create" ? branch : "";
  return <Dialog title="Git 변경 사항" onClose={() => { if (!busy) close(); }}
    actions={<button disabled={busy} onClick={close}>닫기</button>}>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Git 작업 중…</p>}
    {confirm && <section className="git-confirm">
      <p>{confirm === "push" ? "origin에 커밋을 전송합니다. 공개 또는 배포될 수 있습니다." :
        confirm === "commit" ? "아래 스테이징된 파일을 모두 커밋합니다." : "작업 폴더와 열린 글이 변경될 수 있습니다."}</p>
      <button onClick={() => setConfirm(undefined)}>취소</button>
      <button className="primary" onClick={() => void run(confirm, target)}>{target || repo?.branch} · {labels[confirm]} 확인</button>
    </section>}
    <fieldset className="git-tools" disabled={busy || !!confirm}>
      <strong>⑂ {repo?.header}</strong>
      <button onClick={() => void run("status")}>새로고침</button>
      {repo && <>
        <button onClick={() => void run("fetch")}>Fetch</button>
        <button onClick={() => setConfirm("pull")}>Pull · FF only</button>
        <button onClick={() => setConfirm("push")}>Push</button>
        <input aria-label="브랜치" list="branches" placeholder="브랜치 선택 또는 생성" value={branch} onChange={e => setBranch(e.target.value)} />
        <datalist id="branches">{repo.branches?.map(name => <option key={name}>{name}</option>)}</datalist>
        <button disabled={!branch || branch === repo.branch} onClick={() => setConfirm(existing ? "switch" : "create")}>{existing ? "전환" : "생성"}</button>
      </>}
    </fieldset>
    {changed.some(f => f.conflict) && <p>충돌한 글을 열고 상태 표시줄의 Git 충돌 해결을 선택하세요.</p>}
    {repo && <fieldset className="git-grid" disabled={busy || !!confirm}>
      <div>
        {[changed, staged].map((files, index) => <section key={index}>
          <h3>{index ? "스테이징" : "변경 사항"} {files.length}</h3>
          {files.map(file => <div key={file.path} className="git-file">
            <button onClick={() => void run(index ? "index" : "diff", file.path)}>{file.conflict ? "충돌" : file.state} · {file.path}</button>
            {file.path.startsWith(repo.prefix) && file.path.endsWith(".md") && <button onClick={() => open(file.path.slice(repo.prefix.length))}>열기</button>}
            <button aria-label={index ? "스테이징 취소" : "스테이징"} onClick={() => void run(index ? "unstage" : "stage", file.path)}>{index ? "−" : "+"}</button>
          </div>)}
        </section>)}
        <textarea aria-label="Git 커밋 메시지" placeholder="커밋 메시지" value={message} onChange={e => setMessage(e.target.value)} />
        <button disabled={!staged.length || !message.trim()} onClick={() => setConfirm("commit")}>커밋</button>
      </div>
      <div><h3>{selected || "최근 커밋"}</h3>
        <pre>{(selected ? diff || "변경 내용 없음" : repo.log)?.split("\n").map((line, i) =>
          <span key={i} className={line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : ""}>{line}{"\n"}</span>)}</pre>
      </div>
    </fieldset>}
  </Dialog>;
}

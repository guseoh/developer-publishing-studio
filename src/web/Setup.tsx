import { type FormEvent, useState } from "react";
import type { ProjectInfo, StudioState } from "../shared/types.ts";
import { api } from "./api.ts";
import { Mark } from "./Icon.tsx";

export function OpenBlog({ initial, onOpened }: { initial: string; onOpened: (state: StudioState) => void }) {
  const [path, setPath] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    api.open(path).then(onOpened, (reason: Error) => setError(reason.message)).finally(() => setBusy(false));
  };

  return (
    <main className="setup">
      <Mark size={44} />
      <h1>블로그 폴더 열기</h1>
      <p>글이 들어 있는 블로그 저장소의 최상위 폴더 경로를 입력하세요. 다음부터는 자동으로 열립니다.</p>
      <form onSubmit={submit}>
        <label htmlFor="folder">폴더 경로</label>
        <input id="folder" value={path} onChange={(event) => setPath(event.target.value)} placeholder="C:\projects\guseoh.github.io" autoFocus spellCheck={false} aria-describedby={error ? "folder-error" : undefined} aria-invalid={Boolean(error)} />
        {error && <p id="folder-error" className="setup-error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !path.trim()}>{busy ? "여는 중" : "열기"}</button>
      </form>
    </main>
  );
}

export function TrustBlog({ project, onTrusted, onBack }: { project: ProjectInfo; onTrusted: (state: StudioState) => void; onBack: () => void }) {
  const [error, setError] = useState("");
  const [current, setCurrent] = useState(project);

  const allow = () => {
    api.trust(current.fingerprint).then(onTrusted, async (reason: Error) => {
      setError(reason.message);
      const next = await api.state().catch(() => null);
      if (next?.project) setCurrent(next.project);
    });
  };

  return (
    <main className="setup">
      <Mark size={44} />
      <h1>{current.name}의 명령을 실행할까요?</h1>
      <p>Studio는 글을 검사하고 미리 보기 위해 이 폴더에 있는 프로그램을 실행합니다. 직접 만든 블로그가 맞는지 확인하세요.</p>
      <dl>
        <dt>폴더</dt>
        <dd><code>{current.root}</code></dd>
        <dt>실행할 명령</dt>
        <dd><ul>{current.commands.map((command) => <li key={command}><code>{command}</code></li>)}</ul></dd>
      </dl>
      {!current.dependenciesInstalled && <p className="setup-note">미리보기를 보려면 먼저 블로그 폴더에서 <code>npm ci</code>를 실행해야 합니다.</p>}
      {error && <p className="setup-error" role="alert">{error}</p>}
      <div className="setup-actions">
        <button className="primary" onClick={allow}>허용하고 열기</button>
        <button onClick={onBack}>다른 폴더</button>
      </div>
    </main>
  );
}

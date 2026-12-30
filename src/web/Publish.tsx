import { useEffect, useState } from "react";
import type { Issue, PublishRun, PublishStep } from "../shared/types.ts";
import { api } from "./api.ts";
import { Comparison, Dialog } from "./Dialogs.tsx";

const STEPS: [PublishStep, string, string][] = [
  ["check", "글 검사", "링크, 이미지, 글 정보를 확인합니다."],
  ["build", "블로그 빌드", "발행할 내용으로 사이트를 만들어 봅니다."],
  ["push", "GitHub에 올리기", "새 브랜치로 올립니다."],
  ["pull", "PR 만들기", "main에 합치는 요청을 만듭니다."],
  ["validate", "GitHub 검사", "보통 3분쯤 걸립니다. 닫고 다른 글을 써도 됩니다."],
  ["merge", "병합", "main에 합칩니다."],
  ["deploy", "배포 확인", "보통 5분 안에 사이트에 나타납니다. 닫고 다른 글을 써도 됩니다."]
];
const CHANGES = { added: "추가", modified: "수정", deleted: "삭제" };
const TITLES: Record<PublishRun["state"], string> = {
  running: "발행하고 있습니다", review: "이대로 발행할까요?", confirm: "병합할까요?", waiting: "GitHub에서 이어서 해 주세요", failed: "발행을 멈췄습니다", done: "발행했습니다"
};

/** One line for the status bar. */
export function describeRun(run: PublishRun): string {
  if (run.state === "done") return "발행 완료";
  if (run.state === "failed") return "발행 멈춤";
  if (run.state === "review") return "발행 확인 필요";
  if (run.state === "confirm") return "병합 확인 필요";
  if (run.state === "waiting") return "GitHub에서 병합 필요";
  return `발행 중: ${STEPS.find(([step]) => step === run.step)?.[1]}`;
}

type Props = {
  run: PublishRun;
  onClose: () => void;
  onPrepare: () => void;
  onIssue: (issue: Issue) => void;
};

export function PublishSheet({ run, onClose, onPrepare, onIssue }: Props) {
  const [message, setMessage] = useState(run.commitMessage);
  const [comparison, setComparison] = useState<{ before: string; after: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Asks what to do with the pull request before the record of it goes. */
  const [leaving, setLeaving] = useState(false);
  const reviewing = run.state === "review";
  useEffect(() => setMessage(run.commitMessage), [run.commitMessage]);
  useEffect(() => {
    setComparison(null);
    if (!reviewing) return;
    let current = true;
    api.publishComparison(run.id).then((value) => current && setComparison(value), (reason: Error) => setError(reason.message));
    return () => {
      current = false;
    };
  }, [run.id, reviewing, run.preview?.id]);

  const send = (request: Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError("");
    request.then(after, (reason: Error) => setError(reason.message)).finally(() => setBusy(false));
  };
  const discard = () => send(api.cancelPublish(run.id), onClose);
  const pushed = run.state === "failed" && run.step !== "deploy" && Boolean(run.pushed || run.pull);
  const asking = leaving && pushed;
  const remains = run.pull ? `PR #${run.pull.number}` : "브랜치";
  const early = run.step === "check" || run.step === "build";
  const close = <button key="close" onClick={onClose}>닫기</button>;

  const actions = {
    running: early ? [close, <button key="stop" disabled={busy} onClick={discard}>그만두기</button>] : [close],
    review: [
      <button key="go" className="primary" disabled={busy || !message.trim() || !run.preview} onClick={() => {
        if (run.preview) send(api.approvePublish(run.id, message, run.preview.id));
      }}>발행하기</button>,
      <button key="stop" disabled={busy} onClick={discard}>그만두기</button>
    ],
    confirm: [<button key="go" className="primary" disabled={busy} onClick={() => send(api.resumePublish(run.id))}>병합하고 배포하기</button>, close],
    waiting: [close, <button key="stop" disabled={busy} onClick={discard}>지켜보기 그만두기</button>],
    failed: [
      run.retry?.includes("prepare") && <button key="again" className="primary" disabled={busy} onClick={onPrepare}>글을 다시 확인하기</button>,
      run.retry?.includes("resume") && <button key="retry" className={run.retry.includes("prepare") ? undefined : "primary"} disabled={busy} onClick={() => send(api.resumePublish(run.id))}>이 단계 다시 하기</button>,
      close,
      <button key="stop" disabled={busy} onClick={pushed ? () => setLeaving(true) : discard}>기록 지우기</button>
    ],
    done: [<button key="close" className="primary" disabled={busy} onClick={discard}>확인</button>]
  }[run.state];

  return (
    <Dialog title={asking ? "GitHub에 올린 것도 지울까요?" : TITLES[run.state]} onClose={onClose} wide={reviewing} actions={asking ? [
      <button key="close" className="primary" disabled={busy} onClick={() => send(api.cancelPublish(run.id, true), onClose)}>{run.pull ? "PR 닫고 지우기" : "브랜치도 지우기"}</button>,
      <button key="keep" disabled={busy} onClick={discard}>기록만 지우기</button>,
      <button key="back" disabled={busy} onClick={() => setLeaving(false)}>돌아가기</button>
    ] : actions}>
      <div className="publish">
        <p className="publish-post">{run.title}</p>
        {asking && <p>{remains}에 올린 글은 병합하지 않았어도 누구나 볼 수 있습니다. 기록만 지우면 GitHub에 그대로 남고, 다시 발행할 때 PR이 하나 더 생깁니다. 이 컴퓨터의 글은 어느 쪽이든 그대로입니다.</p>}
        {run.message && <p className={run.state === "failed" ? "publish-message failed" : "publish-message"} role={run.state === "failed" ? "alert" : undefined}>{run.message}</p>}
        {error && <p className="publish-message failed" role="alert">{error}</p>}
        {run.link && <p><a className={run.state === "done" ? "strong" : undefined} href={run.link.url} target="_blank" rel="noreferrer">{run.link.label}</a></p>}
        {run.issues && <ul className="publish-issues">{run.issues.map((issue, index) => (
          <li key={index}><button className="problem" onClick={() => onIssue(issue)}>
            <span className={issue.severity === "block" ? "tag-block" : "tag-warn"}>{issue.severity === "block" ? "발행 막힘" : "주의"}</span>
            <span>{issue.fix === "format" ? "블로그 서식과 다릅니다. 눌러서 변경 내용을 확인하세요." : issue.message}</span>
            <span className="problem-place">{issue.file}{issue.fix !== "format" && `:${issue.line}`}</span>
          </button></li>
        ))}</ul>}
        {run.issues?.some((issue) => issue.rule === "external-link") && <p className="hint">브라우저에서는 열리는 페이지라면 글의 "더 보기"에 있는 "외부 링크 확인"에서 예외로 둘 수 있습니다.</p>}
        {run.log && <pre className="publish-log" tabIndex={0} aria-label="실행 기록">{run.log}</pre>}
        {!reviewing && run.state !== "done" && <Steps run={run} />}
        {run.notes.map((note) => <p key={note} className="hint">{note}</p>)}
        {reviewing && <>
          {run.preview && <div className="publish-preview">
            <a className="strong" href={run.preview.url} target="_blank" rel="noreferrer noopener">실제 페이지 미리보기</a>
            <p className="hint">이 컴퓨터에서만 {new Date(run.preview.expiresAt).toLocaleTimeString("ko")}까지 열립니다. 브라우저에서 화면 크기와 테마를 바꿔 확인할 수 있습니다. 외부 댓글·분석·이미지 요청은 차단됩니다.</p>
            <p className="hint">확인한 변경: <code>{run.preview.tree.slice(0, 12)}</code> · 승인 또는 취소하면 미리보기가 종료됩니다.</p>
          </div>}
          <label>커밋 메시지<textarea rows={message.includes("\n") ? 3 : 1} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
          <Files run={run} />
          {run.manual && <p className="publish-message">{run.manual} 브랜치까지만 올리고, PR 만들기와 병합은 GitHub에서 직접 합니다.</p>}
          <p className="hint">저장소가 공개라 발행하기를 누르는 순간부터 누구나 볼 수 있습니다. GitHub 검사를 통과하면 자동으로 병합하고 배포합니다.</p>
          {comparison && <Comparison before={comparison.before} after={comparison.after} />}
        </>}
      </div>
    </Dialog>
  );
}

function Files({ run }: { run: PublishRun }) {
  return <ul className="publish-files" aria-label="발행할 파일">{run.files.map((file) => (
    <li key={file.path}>
      <span className="tag-draft">{CHANGES[file.change]}</span>
      <span className="mono">{file.path}</span>
      {file.reason && <span className="hint">{file.reason}</span>}
    </li>
  ))}</ul>;
}

function Steps({ run }: { run: PublishRun }) {
  const current = STEPS.findIndex(([step]) => step === run.step);
  return (
    <ol className="publish-steps">
      {STEPS.map(([step, label, detail], index) => {
        const state = index < current ? "done" : index > current ? "next" : run.state === "failed" ? "failed" : run.state === "running" ? "running" : "waiting";
        return (
          <li key={step} data-state={state} aria-current={index === current ? "step" : undefined}>
            <span>{label}</span>
            {state === "done" && <span className="hint">{step === "pull" && run.pull ? <a href={run.pull.url} target="_blank" rel="noreferrer">#{run.pull.number}</a> : "완료"}</span>}
            {state === "running" && <span className="hint">{detail}</span>}
            {state === "failed" && <span className="hint">멈춤</span>}
          </li>
        );
      })}
    </ol>
  );
}

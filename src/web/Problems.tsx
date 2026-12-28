import { lineLabel } from "../shared/lines.ts";
import type { CheckStatus, Issue, PostSummary } from "../shared/types.ts";
import { Icon } from "./Icon.tsx";
import { explain } from "./InfoForm.tsx";

type Props = { check: CheckStatus; posts: PostSummary[]; current: string | null; onGo: (issue: Issue) => void; onFormat: () => void; onRetry: () => void; onClose: () => void };

export function Problems({ check, posts, current, onGo, onFormat, onRetry, onClose }: Props) {
  const mine = check.issues.filter((issue) => issue.file === current);
  const others = check.issues.filter((issue) => issue.file !== current);
  const row = (issue: Issue, showFile: boolean) => (
    <li key={`${issue.file}:${issue.line}:${issue.rule}:${issue.message}`}>
      <button className="problem" onClick={() => onGo(issue)}>
        <span className={issue.severity === "block" ? "tag-block" : "tag-warn"}>{issue.severity === "block" ? "발행 막힘" : "확인"}</span>
        <span>{explain(issue)}</span>
        <span className="problem-place">{showFile && `${issue.file} `}{lineLabel(issue.line, posts.find((entry) => entry.path === issue.file)?.infoLines)}</span>
      </button>
      {issue.fix === "format" && !showFile && <button onClick={onFormat}>포맷 적용</button>}
    </li>
  );
  return (
    <section className="problems" aria-label="문제 목록">
      <button className="icon-button problems-close" aria-label="문제 목록 닫기" title="닫기" onClick={onClose}><Icon name="close" /></button>
      {check.state === "failed" && <div className="problems-failed" role="alert"><pre>{check.message}</pre><button onClick={onRetry}>다시 검사</button></div>}
      {mine.length > 0 && <ul>{mine.map((issue) => row(issue, false))}</ul>}
      {mine.length === 0 && check.state !== "failed" && <p className="empty">이 글에는 문제가 없습니다.</p>}
      {others.length > 0 && <><h2>다른 글</h2><ul>{others.map((issue) => row(issue, true))}</ul></>}
    </section>
  );
}

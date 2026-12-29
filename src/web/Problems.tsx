import { lineLabel } from "../shared/lines.ts";
import type { Ref } from "react";
import type { CheckStatus, Issue, PostSummary } from "../shared/types.ts";
import { Icon } from "./Icon.tsx";
import { explain } from "./InfoForm.tsx";

type Props = { ref: Ref<HTMLElement>; check: CheckStatus; posts: PostSummary[]; current: string | null; onGo: (issue: Issue) => void; onFormat: () => void; onRetry: () => void; onClose: () => void };

export function Problems({ ref, check, posts, current, onGo, onFormat, onRetry, onClose }: Props) {
  const mine = check.issues.filter((issue) => issue.file === current);
  const others = check.issues.filter((issue) => issue.file !== current);
  const row = (issue: Issue, showFile: boolean) => (
    <li key={`${issue.file}:${issue.line}:${issue.rule}:${issue.message}`}>
      <button className="problem" onClick={() => onGo(issue)}>
        <span className={issue.severity === "block" ? "tag-block" : "tag-warn"}>{issue.severity === "block" ? "발행 막힘" : "주의"}</span>
        <span>{issue.fix === "format" ? "블로그 서식과 다릅니다. 변경 위치와 내용을 확인하세요." : explain(issue)}</span>
        <span className="problem-place">{showFile && issue.file}{issue.fix !== "format" && ` ${lineLabel(issue.line, posts.find((entry) => entry.path === issue.file)?.infoLines)}`}</span>
      </button>
      {issue.fix === "format" && !showFile && <button onClick={onFormat}>변경 확인</button>}
    </li>
  );
  return (
    <section ref={ref} tabIndex={-1} className="problems" aria-label="문제 목록">
      <button className="icon-button problems-close" aria-label="문제 목록 닫기" title="닫기" onClick={onClose}><Icon name="close" /></button>
      {check.state === "failed" && <div className="problems-failed" role="alert"><pre>{check.message}</pre><button onClick={onRetry}>다시 검사</button></div>}
      {check.state === "running" && <p className="empty">검사 중</p>}
      {mine.length === 0 && check.state === "done" && <p className="empty">이 글에는 문제가 없습니다.</p>}
      {([mine, others] as const).map((issues, index) => issues.length > 0 && (
        <div key={index}>
          <h2>{index ? "다른 글 · 각 글의 검사 결과" : "현재 글"}</h2>
          {(["block", "warn"] as const).map((severity) => {
            const group = issues.filter((issue) => issue.severity === severity);
            return group.length > 0 && <ul key={severity} aria-label={severity === "block" ? "발행 막힘" : "주의"}>
              {group.map((issue) => row(issue, index === 1))}
            </ul>;
          })}
        </div>
      ))}
    </section>
  );
}

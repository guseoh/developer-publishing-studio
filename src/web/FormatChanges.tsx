import { diffLines } from "diff";
import { lineLabel, infoLines } from "../shared/lines.ts";

const count = (value: string) => value.split("\n").length - Number(value.endsWith("\n"));
const visible = (value: string) => value.replace(/\t/g, "→").replace(/ +$/gm, spaces => "·".repeat(spaces.length));

export function FormatChanges({ before, after }: { before: string; after: string }) {
  const parts = diffLines(before, after);
  const info = infoLines(before);
  let line = 1;
  const changes = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!part.added && !part.removed) {
      line += count(part.value);
      continue;
    }
    const old = part.removed ? part.value : "";
    const next = part.added ? part.value : parts[i + 1]?.added ? parts[++i]!.value : "";
    const near = parts[i + 1]?.value.split("\n").find(s => s.trim())?.trim().slice(0, 65);
    const where = lineLabel(line, info);
    line += old ? count(old) : 0;
    const blank = !(old + next).trim();
    const delta = (next ? count(next) : 0) - (old ? count(old) : 0);
    const ending = old && next && old.trimEnd() === next.trimEnd() && old.endsWith("\n") !== next.endsWith("\n");
    const reason = blank && delta ? `빈 줄 ${Math.abs(delta)}개 ${delta < 0 ? "삭제" : "추가"}`
      : ending ? `줄바꿈 ${next.endsWith("\n") ? "추가" : "삭제"}`
      : old && next && old.trimEnd() === next.trimEnd() ? "줄 끝 공백 정리"
      : old && next ? "문자 또는 공백 변경" : old ? "내용 삭제" : "내용 추가";
    changes.push(<li key={i}>
      <strong>{where} · {reason}</strong>
      {near && <p className="hint">다음 내용 · {near}</p>}
      {!blank && <pre>{old && <span>기존  {visible(old)}</span>}{next && <span>변경  {visible(next)}</span>}</pre>}
    </li>);
  }
  return <>
    <p>블로그 포맷 규칙에 따라 {changes.length}곳을 정리합니다. 적용하면 글이 저장되고 다시 검사됩니다.</p>
    <ol className="format-changes">{changes}</ol>
  </>;
}

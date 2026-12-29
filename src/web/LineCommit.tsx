import { useEffect, useState } from "react";
import type { Blame } from "../shared/types.ts";
import { ago } from "./ago.ts";
import { api } from "./api.ts";

const full = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeStyle: "short" });
type Props = { annotate: (line: number, label: string) => void; post: string; text: string; line: number; /** Changes when there may be new commits. */ version: number; onOpen: (commit: string) => void };

/** The commit that last changed the line with the cursor. */
export function LineCommit({ post, text, line, version, onOpen, annotate }: Props) {
  const [known, setKnown] = useState<{ text: string; blame: Blame } | null>(null);
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    // Commits are also made in a terminal, which takes the focus away from here.
    const back = () => setVisit((value) => value + 1);
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, []);
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => {
      api.blame(post, text).then((blame) => !stale && setKnown({ text, blame }), () => !stale && setKnown(null));
    }, 400);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [post, text, version, visit]);

  // While typing, line numbers belong to a text that is already gone.
  const commit = known?.text === text ? known.blame.commits[known.blame.lines[line - 1] ?? ""] : undefined;
  useEffect(() => {
    annotate(line, commit && !commit.cut ? [commit.author, ago(commit.date), commit.subject].join(" · ") : "");
  }, [annotate, line, commit]);
  if (!known?.blame.lines.length || known.text !== text) return null;
  if (!commit) return <span className="line-commit">아직 커밋하지 않은 줄</span>;
  if (commit.cut) return <button className="line-commit" title="이 컴퓨터에는 최근 커밋만 있어 언제 바꿨는지 알 수 없습니다. 누르면 전체 기록을 받는 방법이 나옵니다." onClick={() => onOpen(commit.id)}>받지 않은 옛 커밋</button>;
  return (
    <button className="line-commit" title={`이 줄을 마지막으로 바꾼 커밋\n${commit.subject}\n${commit.author}, ${full.format(new Date(commit.date))}`} onClick={() => onOpen(commit.id)}>
      <span>{ago(commit.date)}</span><span className="line-commit-subject">{commit.subject}</span>
    </button>
  );
}

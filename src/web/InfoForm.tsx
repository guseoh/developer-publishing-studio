import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Field, Library, PostSummary } from "../shared/types.ts";
import { fits, readInfo, type Value } from "../shared/frontmatter.ts";

const LABELS: Record<string, string> = {
  title: "제목", description: "설명", date: "작성일", updated: "고친 날", lastVerified: "다시 확인한 날", category: "카테고리", tags: "태그",
  series: "시리즈", chapter: "읽는 순서", summary: "다루는 것", testedWith: "검증 환경", cover: "목록 썸네일", draft: "초안",
  featured: "추천 글", slug: "주소 바꾸기", aliases: "예전 주소", commentKey: "댓글 연결 키"
};
const HINTS: Record<string, string> = {
  description: "이 글이 답하는 질문이나 범위를 한두 문장으로",
  summary: "한 줄에 하나씩", aliases: "한 줄에 하나씩, /blog/…/", testedWith: "한 줄에 하나씩, Java: 21"
};
const FIRST = ["title", "description", "date", "category", "tags", "series", "chapter", "draft"];
const NEW_SERIES = "\0new";

export type Change = { key: string; value: Value; date?: boolean };
type Props = { text: string; library: Library; posts: PostSummary[]; images: string[]; onChange: (changes: Change[]) => void; onNewSeries: () => void };

export function InfoForm({ text, library, posts, images, onChange, onNewSeries }: Props) {
  const info = useMemo(() => readInfo(text), [text]);
  const categories = useMemo(() => mostUsed(posts.map((post) => post.category)), [posts]);
  const tags = useMemo(() => {
    const names = library.tags.map((tag) => tag.name);
    const known = new Set(library.tags.flatMap((tag) => [tag.name, ...tag.aliases]).map((name) => name.toLowerCase()));
    return [...names, ...mostUsed(posts.flatMap((post) => post.tags)).filter((name) => !known.has(name.toLowerCase()))];
  }, [library.tags, posts]);

  if (info.locked) return <section className="info" aria-label="글 정보"><p className="empty">{info.locked}</p></section>;
  if (!library.fields.length) return <section className="info" aria-label="글 정보"><p className="empty">블로그 개발 서버가 시작되면 글 정보 항목이 나타납니다. 그동안은 원문에서 고칠 수 있습니다.</p></section>;

  const chooseSeries = (id: string) => {
    if (id === NEW_SERIES) return onNewSeries();
    onChange(seriesChanges(id, posts));
  };
  const control = (field: Field): ReactNode => {
    const value = info.values[field.name];
    const label = LABELS[field.name] ?? field.name;
    const set = (next: Value) => onChange([{ key: field.name, value: next ?? (field.required ? "" : undefined), date: field.kind === "date" }]);
    if (!fits(value, field.kind)) return <Row key={field.name} name={field.name} label={label}>{() => <span className="info-locked">원문에서 고쳐 주세요</span>}</Row>;
    if (field.name === "series") {
      return <Row key={field.name} name={field.name} label={label}>{(id) => (
        <select id={id} value={String(value ?? "")} onChange={(event) => chooseSeries(event.target.value)}>
          <option value="">없음</option>
          {value !== undefined && value !== "" && !library.series.some((entry) => entry.id === value) && <option value={String(value)}>{String(value)} (등록되지 않음)</option>}
          {library.series.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
          <option value={NEW_SERIES}>새 시리즈 만들기…</option>
        </select>
      )}</Row>;
    }
    return <Row key={field.name} name={field.name} label={label}>{(id) => {
      switch (field.kind) {
        case "boolean": return <input id={id} type="checkbox" checked={value === true} onChange={(event) => set(event.target.checked || undefined)} />;
        case "date": return <input id={id} type="date" value={String(value ?? "")} onChange={(event) => set(event.target.value || undefined)} />;
        case "number": return <Draft id={id} type="number" value={String(value ?? "")} onCommit={(next) => set(next === "" || !Number.isFinite(Number(next)) ? undefined : Number(next))} />;
        case "list": return field.name === "tags"
          ? <Tags id={id} value={(value ?? []) as string[]} options={tags} library={library} onChange={(next) => onChange([{ key: "tags", value: next }])} />
          : <Draft id={id} lines={3} hint={HINTS[field.name]} value={((value ?? []) as string[]).join("\n")} onCommit={(next) => {
              const items = next.split("\n").map((line) => line.trim()).filter(Boolean);
              set(items.length ? items : undefined);
            }} />;
        case "map": return <Draft id={id} lines={3} hint={HINTS[field.name]} value={Object.entries((value ?? {}) as Record<string, string>).map(([name, item]) => `${name}: ${item}`).join("\n")} onCommit={(next) => {
          const items = next.split("\n").map((line) => line.match(/^\s*([^:]+?)\s*:\s*(\S.*?)\s*$/)).filter((match) => match !== null);
          set(items.length ? Object.fromEntries(items.map((match) => [match[1]!, match[2]!])) : undefined);
        }} />;
        case "text": return <Draft
          id={id} value={String(value ?? "")} hint={HINTS[field.name]} wrap={field.name === "description"}
          options={field.name === "category" ? categories : field.name === "cover" ? images : undefined}
          onCommit={(next) => set(next || undefined)}
        />;
      }
    }}</Row>;
  };

  const first = FIRST.flatMap((name) => library.fields.filter((field) => field.name === name));
  const rest = library.fields.filter((field) => !FIRST.includes(field.name));
  const used = rest.filter((field) => info.values[field.name] !== undefined).length;
  return (
    <section className="info" aria-label="글 정보">
      <div className="info-fields">{first.map(control)}</div>
      {rest.length > 0 && (
        <details>
          <summary>다른 항목{used > 0 && ` (${used}개 사용 중)`}</summary>
          <div className="info-fields">{rest.map(control)}</div>
        </details>
      )}
    </section>
  );
}

/** A series and its reading order belong together, so both change at once. */
export function seriesChanges(id: string, posts: PostSummary[]): Change[] {
  const last = Math.max(0, ...posts.filter((post) => post.series === id).map((post) => post.chapter ?? 0));
  return [{ key: "series", value: id || undefined }, { key: "chapter", value: id ? last + 1 : undefined }];
}

function mostUsed(values: string[]): string[] {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko")).map(([value]) => value);
}

function Row({ name, label, children }: { name: string; label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="info-row" data-field={name}><label htmlFor={id}>{label}</label>{children(id)}</div>;
}

type DraftProps = { id: string; value: string; onCommit: (value: string) => void; type?: string; hint?: string; options?: string[]; lines?: number; wrap?: boolean };

/**
 * Keeps what is being typed, such as a trailing space, while the post gets the
 * finished value. Half-typed Hangul syllables are not written to the post.
 */
function Draft({ id, value, onCommit, type = "text", hint, options, lines, wrap = false }: DraftProps) {
  const [draft, setDraft] = useState(value);
  const sent = useRef(value);
  useEffect(() => {
    if (value !== sent.current) setDraft(value);
    sent.current = value;
  }, [value]);
  const commit = (next: string) => {
    const finished = next.trim();
    if (finished === sent.current) return;
    sent.current = finished;
    onCommit(finished);
  };
  const shared = {
    id, value: draft, placeholder: hint,
    onChange: (event: { target: { value: string }; nativeEvent: Event }) => {
      const next = wrap ? event.target.value.replace(/\n/g, " ") : event.target.value;
      setDraft(next);
      if (!(event.nativeEvent as InputEvent).isComposing) commit(next);
    },
    onCompositionEnd: (event: { currentTarget: { value: string } }) => commit(event.currentTarget.value),
    onBlur: () => setDraft((current) => (lines ? value : current.trim()))
  };
  if (lines || wrap) return <textarea rows={lines ?? 2} {...shared} />;
  return <>
    <input type={type} {...(type === "number" ? { min: 1 } : {})} {...(options ? { list: `${id}-options` } : {})} autoComplete="off" {...shared} />
    {options && <datalist id={`${id}-options`}>{options.map((option) => <option key={option} value={option} />)}</datalist>}
  </>;
}

function Tags({ id, value, options, library, onChange }: { id: string; value: string[]; options: string[]; library: Library; onChange: (value: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const has = (tag: string) => value.some((entry) => entry.trim().toLowerCase() === tag.toLowerCase());
  const add = (text: string) => {
    const added: string[] = [];
    for (const part of text.split(",").map((entry) => entry.trim()).filter(Boolean)) {
      // The blog shows a known tag under one name, so that name is written.
      const name = library.tags.find((tag) => [tag.name, ...tag.aliases].some((entry) => entry.toLowerCase() === part.toLowerCase()))?.name ?? part;
      if (!has(name) && !added.some((entry) => entry.toLowerCase() === name.toLowerCase())) added.push(name);
    }
    setDraft("");
    if (added.length) onChange([...value, ...added]);
  };
  return (
    <div className="tags">
      {value.map((tag, index) => (
        <span className="tag" key={`${tag}-${index}`}>{tag}
          <button aria-label={`${tag} 태그 빼기`} onClick={() => onChange(value.filter((_, position) => position !== index))}>×</button>
        </span>
      ))}
      <input
        id={id} value={draft} list={`${id}-options`} placeholder="태그 입력 후 Enter" autoComplete="off"
        onChange={(event) => {
          const picked = !(event.nativeEvent as InputEvent).isComposing && options.includes(event.target.value) && !(event.nativeEvent as InputEvent).inputType?.startsWith("insertText");
          if (picked || event.target.value.endsWith(",")) add(event.target.value);
          else setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            add(draft);
          } else if (event.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => add(draft)}
      />
      <datalist id={`${id}-options`}>{options.filter((option) => !has(option)).map((option) => <option key={option} value={option} />)}</datalist>
    </div>
  );
}

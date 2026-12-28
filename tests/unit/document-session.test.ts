import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { ConflictError, DocumentSession, type SaveState } from "../../src/web/document-session.ts";

/** A disk with the same compare-before-write rule as the server. */
function setup(source = "처음") {
  let version = 1;
  const disk = { source: source as string | null, hash: "h1" };
  const kept: string[] = [];
  const saves: string[] = [];
  const states: string[] = [];
  const replaced: string[] = [];
  const noticed: string[] = [];
  const control = { fail: false, delay: 0, composing: false };
  const document = () => (disk.source === null ? null : { path: "a.md", source: disk.source, hash: disk.hash });
  const session = new DocumentSession({ path: "a.md", source, hash: "h1" }, {
    read: async () => {
      const current = document();
      if (!current) throw new ConflictError(null);
      return current;
    },
    save: async (_path, text, base) => {
      await sleep(control.delay);
      if (control.fail) throw new Error("연결 끊김");
      if ((disk.source === null ? null : disk.hash) !== base) throw new ConflictError(document());
      write(text);
      saves.push(text);
      return { path: "a.md", source: text, hash: disk.hash };
    },
    keep: async (_path, text) => kept.push(text)
  }, {
    onState: (state: SaveState) => states.push(state.kind),
    onReplace: (text) => replaced.push(text),
    onOutside: (before) => noticed.push(before),
    isComposing: () => control.composing
  }, { idle: 20, composing: 5, retry: 20, missing: 10 });
  const write = (text: string | null) => {
    disk.source = text;
    disk.hash = `h${(version += 1)}`;
  };
  return { session, disk, kept, saves, states, replaced, noticed, control, outside: (text: string | null, own = false) => { write(text); session.external(text === null ? null : disk.hash, own); } };
}

test("입력을 멈추면 한 번만 저장한다", async () => {
  const { session, saves, states } = setup();
  for (const text of ["가", "가나", "가나다"]) session.edit(text);
  await sleep(60);
  assert.deepEqual(saves, ["가나다"]);
  assert.equal(session.state.kind, "saved");
  assert.deepEqual([...new Set(states)], ["dirty", "saving", "saved"]);
});

test("한글 조합 중에는 저장을 미룬다", async () => {
  const { session, saves, control } = setup();
  control.composing = true;
  session.edit("하");
  await sleep(60);
  assert.deepEqual(saves, []);
  session.edit("한");
  control.composing = false;
  await sleep(60);
  assert.deepEqual(saves, ["한"]);
});

test("저장하는 동안 입력한 내용도 이어서 저장한다", async () => {
  const { session, saves, control } = setup();
  control.delay = 20;
  session.edit("A");
  const done = session.flush();
  await sleep(5);
  session.edit("AB");
  assert.equal(await done, true);
  assert.deepEqual(saves, ["A", "AB"]);
});

test("내 저장으로 생긴 파일 변경 알림은 무시한다", async () => {
  const { session, disk, control, replaced } = setup();
  control.delay = 10;
  session.edit("A");
  const done = session.flush();
  await sleep(5);
  session.external("아직 모르는 해시");
  await done;
  session.external(disk.hash);
  await sleep(30);
  assert.equal(session.state.kind, "saved");
  assert.deepEqual(replaced, []);
});

test("고친 내용이 없으면 밖에서 바뀐 내용을 불러온다", async () => {
  const { session, outside, replaced, noticed } = setup();
  outside("밖");
  await sleep(10);
  assert.deepEqual(replaced, ["밖"]);
  assert.deepEqual(noticed, ["처음"]);
  session.edit("밖+내것");
  assert.equal(await session.flush(), true);
});

test("Studio가 바꾼 내용은 알리지 않고, 쓰던 내용과 합친다", async () => {
  const { session, outside, replaced, noticed, disk } = setup("제목\n초안\n\n본문");
  session.edit("제목\n초안\n\n본문 이어서");
  outside("제목\n\n본문", true);
  await sleep(10);
  assert.deepEqual(replaced, ["제목\n\n본문 이어서"]);
  await sleep(50);
  assert.equal(session.state.kind, "saved");
  assert.equal(disk.source, "제목\n\n본문 이어서");
  outside("새 제목\n\n본문 이어서", true);
  await sleep(10);
  assert.equal(session.text, "새 제목\n\n본문 이어서");
  assert.deepEqual(noticed, []);

  session.edit("내 제목\n\n본문 이어서");
  outside("다른 제목\n\n본문 이어서", true);
  await sleep(10);
  assert.equal(session.state.kind, "conflict", "같은 곳을 고쳤으면 묻는다");
});

test("둘 다 고쳤으면 멈추고, 고를 때까지 저장하지 않는다", async () => {
  const { session, outside, saves, disk } = setup();
  session.edit("내것");
  outside("밖");
  await sleep(10);
  assert.equal(session.state.kind, "conflict");
  session.edit("내것 계속");
  await sleep(50);
  assert.equal(await session.flush(), false);
  assert.deepEqual(saves, []);
  assert.equal(disk.source, "밖");
  await session.resolve("mine");
  assert.equal(disk.source, "내것 계속");
  assert.equal(session.state.kind, "saved");
});

test("디스크 내용을 고르면 내 내용은 기록에 남긴다", async () => {
  const { session, disk, outside, kept, replaced } = setup();
  session.edit("내것");
  outside("밖");
  await sleep(10);
  await session.resolve("disk");
  assert.deepEqual([kept, replaced, disk.source, session.text], [["내것"], ["밖"], "밖", "밖"]);
});

test("고르는 사이 디스크가 또 바뀌면 덮어쓰지 않고 다시 묻는다", async () => {
  const { session, outside, disk } = setup();
  session.edit("내것");
  outside("밖1");
  await sleep(10);
  disk.source = "밖2";
  disk.hash = "다른 해시";
  await session.resolve("mine");
  assert.equal(session.state.kind, "conflict");
  assert.equal(disk.source, "밖2");
});

test("같은 내용으로 바뀌었다면 묻지 않는다", async () => {
  const { session, outside } = setup();
  session.edit("같음");
  outside("같음");
  await sleep(40);
  assert.equal(session.state.kind, "saved");
});

test("파일이 삭제되면 알리고, 원하면 다시 만든다", async () => {
  const { session, outside, disk } = setup();
  outside(null);
  await sleep(40);
  assert.deepEqual(session.state, { kind: "conflict", disk: null });
  await session.resolve("mine");
  assert.equal(disk.source, "처음");
});

test("삭제했다가 바로 다시 만든 파일은 삭제로 보지 않는다", async () => {
  const { session, outside, replaced } = setup();
  outside(null);
  await sleep(3);
  outside("교체됨");
  await sleep(40);
  assert.equal(session.state.kind, "saved");
  assert.deepEqual(replaced, ["교체됨"]);
});

test("저장에 실패하면 내용을 지키고 다시 시도한다", async () => {
  const { session, control, disk } = setup();
  control.fail = true;
  session.edit("중요");
  assert.equal(await session.flush(), false);
  assert.equal(session.state.kind, "error");
  assert.equal(session.hasUnsavedText, true);
  control.fail = false;
  await sleep(60);
  assert.equal(disk.source, "중요");
});

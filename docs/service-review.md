# 유사 서비스·사용자 후기 조사와 개선안

> 이 문서는 12월 28일 당시의 조사 기록이다. 구현 이후의 판단은 [12월 30일 Inkit 후속 조사와 우선순위](service-review-2026-12-30.md)를 참고한다.

- 조사일: 2026-12-28 (Studio `a9b0ded`, 블로그 `3167fff` 기준)
- 앞선 문서: 블로그 저장소의 [사전 조사](https://github.com/guseoh/guseoh.github.io/blob/main/docs/studio/research.md)와 [설계](https://github.com/guseoh/guseoh.github.io/blob/main/docs/studio/design.md). 그때 열지 못한 Hacker News·velog·공식 문서를 더하고, 구현된 코드와 비교했다.

## 1. 결론

1. **기능을 더하기 전에 발행부터 고쳐야 한다.** 지금은 새 공개 글을 발행하면 GitHub 검사에서 실패한다. 블로그의 E2E 테스트가 홈의 글 수를 6개로 고정해 두었기 때문이다. 실제로 `test2` 글이 이 이유로 막혔다(4.1).
2. **마지막으로 쓴 글을 잃는 경우가 있다.** 저장된 글을 다른 프로그램이 바꾸면 화면이 알림 없이 바뀌고, 직전 내용은 저장 기록에도 `Ctrl+Z`에도 남지 않는다(4.2).
3. **"실제 화면 미리보기"는 더 이상 우리만의 강점이 아니다.** Sveltia CMS가 조사 당일 Astro 실제 페이지 미리보기를 내놓았다. 반면 우리 미리보기는 본문만 보여 준다.
4. **남은 강점은 분명하다.** 바꾸지 않은 원문의 보존, 블로그 전용 문법과 검사, 이미지 이름 변경, 보호된 `main`에 PR로 발행하고 배포까지 확인하는 흐름을 한 번에 갖춘 도구는 이번에도 찾지 못했다.

## 2. 근거 수준

| 표시 | 뜻 |
|---|---|
| **사용자** | 만든 사람과 관계없는 사용자가 직접 쓴 후기·이슈. 원문을 읽음 |
| **제작자** | 공식 문서, 릴리스 노트, 만든 사람의 글. 원문을 읽음 |
| **경쟁사** | 경쟁 제품이나 관련 서비스를 파는 쪽의 평가. 원문을 읽음 |
| **실행** | 이 PC나 GitHub 기록에서 직접 확인 |

한계:

- 후기는 개발자 쪽에 치우쳐 있고, 이슈는 불편한 사람이 쓰므로 만족도를 뜻하지 않는다.
- Reddit 후기는 찾지 못했다. Astro Editor의 Hacker News 글에는 댓글이 없었다.
- 한국어 후기 중 2026년에 쓰인 것은 1건뿐이다. 나머지는 2021~2024년 글이라 연도를 함께 적었다.
- 어느 서비스도 직접 설치해 써 보지는 않았다.

## 3. 서비스별 장단점

별 수와 버전은 조사일의 GitHub 값이다.

| 서비스 | 형태 | 별·최신 버전 | 우리와 겹치는 부분 |
|---|---|---|---|
| [Astro Editor](https://github.com/dannysmith/astro-editor) | 데스크톱 앱 | 515 · 1.2.2 | 가장 가까운 대안. 로컬 글쓰기 |
| [Sveltia CMS](https://github.com/sveltia/sveltia-cms) | 웹 관리자 | 3.2k · 5.26.0 | 실제 페이지 미리보기, Git 저장 |
| [Pages CMS](https://github.com/hunvreus/pagescms) | 호스팅·자체 서버 | 4.4k · 3.10.0 | GitHub 기반 편집, 배포 상태 |
| [Morrisson](https://lexingtonthemes.com/morrisson) | 데스크톱 앱, 유료 | 비공개 | 발행 전 점검, 파일 기록, Git 발행 |
| [EmDash](https://github.com/emdash-cms/emdash) | DB를 쓰는 Astro CMS | 15k · 1.8.0 | Astro 블로그 운영 |
| [Enveloppe](https://github.com/Enveloppe/obsidian-enveloppe) | Obsidian 플러그인 | 915 · 8.0.0-8 | 위키링크 변환, PR 자동화 |
| velog·티스토리 | 블로그 플랫폼 | - | 바로 쓰고 바로 발행 |

Front Matter, Keystatic, Decap, Markstage, goastro는 사전 조사의 평가에서 바뀐 점을 찾지 못해 다시 적지 않는다.

### Astro Editor

- **장점**: 글 정보 폼과 초안 표시가 글쓰기에 가장 도움이 됐다는 평가다([사용자](https://grooovinger.com/notes/2026-01-12astro-editor), 2026-01). 터미널을 모르는 고객에게 로컬 CMS로 준 사람도 있다([사용자](https://github.com/dannysmith/astro-editor/issues/360), 2026-11). 1.2.0에는 영어 맞춤법 검사와 Git 탭이 들어갔다([제작자](https://github.com/dannysmith/astro-editor/releases/tag/v1.2.0)).
- **단점**: 글자 크기와 대비를 조절하기 어렵고 날짜가 하루 어긋나는 버그가 있었다(같은 2026-01 후기). 앱 안의 미리보기가 없다. #360에서 비개발자가 막힌 곳은 미리보기, 발행, 사이트 다시 찾기였다.
- **예정된 기능**: [발행 준비 점검 #403](https://github.com/dannysmith/astro-editor/issues/403), [밖에서 바뀐 내용 표시 #402](https://github.com/dannysmith/astro-editor/issues/402), [쓰는 중인 글 모아 보기 #405](https://github.com/dannysmith/astro-editor/issues/405). 모두 열려 있다.

### Sveltia CMS

- **장점**: 직접 만든 도구를 다듬느라 글을 못 쓰던 사용자가 옮긴 뒤 커밋·빌드의 마찰이 줄었다고 했다([사용자](https://alexover.dev/articles/how-sveltia-cms-saved-my-blog/), 2026-01). 5.26.0부터 저장 전 내용을 사이트의 실제 레이아웃으로 보여 준다([제작자](https://github.com/sveltia/sveltia-cms/releases/tag/v5.26.0)).
- **단점**: Astro 플러그인은 Windows에서 시험하지 않았다. 배포된 사이트에서 미리 볼 때 블로그의 remark 플러그인을 쓰려면 브라우저에서 돌도록 따로 설정해야 한다([제작자](https://sveltiacms.app/docs/frameworks/astro/plugin)).

### Pages CMS

- **장점**: 설정 파일 하나로 시작한다. Decap의 설정이 번거로웠던 사람들이 반겼다([사용자](https://news.ycombinator.com/item?id=39467132), 2024-02).
- **단점**: 같은 토론에서 모든 저장소의 권한을 요구하는 점, 처음 설정의 혼란, 이미지 설정이 없으면 편집기가 뜨지 않는 버그가 지적됐다. 직원들이 저장 후 실제 페이지로 가는 길을 계속 요청했고([사용자](https://github.com/hunvreus/pagescms/issues/190), 2026-10) 조사 당일 3.10.0에 추가됐다. 저장 전 실시간 미리보기는 유료이고, 빌드의 플러그인과 결과가 다를 수 있다([제작자](https://pagescms.org/docs/guides/website-preview/)).

### Morrisson

- **장점**: 발행 전 필수 항목 점검, 파일별 기록, 초안마다 별도 브랜치. 49달러를 한 번 낸다([제작자](https://lexingtonthemes.com/morrisson)).
- **단점**: 독립적인 후기를 찾지 못했다. 품질은 판단할 수 없다.

### EmDash

- **장점**: 다시 빌드하지 않아도 글이 공개된다([경쟁사](https://wayf.ai/blog/emdash-cms-review/), 2026-12, 직접 시험).
- **단점**: 데이터베이스를 운영해야 하고, 플러그인 보안 격리는 Cloudflare에서만 된다([경쟁사](https://ma.tt/2026/04/emdash-feedback/), 2026-04). Markdown 파일이 원본인 이 블로그에는 맞지 않는다.

### Obsidian에서 발행하기

- **장점**: 노트 앱에서 쓰고 커밋·푸시로 끝낸다([사용자](https://nickang.com/how-to-publish-a-blog-using-obsidian-with-astro/), 2026-06).
- **단점**: 이미지 크기 문법과 위키링크를 Astro가 몰라 변환 스크립트를 만들어야 했다([사용자](https://karimould.dev/posts/using-my-obsidian-vault-but-not-all-if-it-for-my-astro-page/), 2026-05). Enveloppe에는 브랜치에 올리고도 [PR을 만들지 못하는 문제](https://github.com/Enveloppe/obsidian-enveloppe/issues/424)와 [엉뚱한 PR을 고를 수 있는 문제](https://github.com/Enveloppe/obsidian-enveloppe/issues/423)가 열려 있다(사용자, 2026-10).

### 블로그 플랫폼

- **장점**: GitHub 블로그에서 velog로 간 이유는 글쓰기에 드는 시간과 끝없는 유지보수였다([2021](https://velog.io/@dev2820/%EA%B0%9C%EC%9D%B8-%EB%B8%94%EB%A1%9C%EA%B7%B8-%EB%A7%8C%EB%93%A0-%ED%9B%84%EA%B8%B0-velog%EB%A1%9C-%EC%98%AE%EA%B8%B4-%EC%9D%B4%EC%9C%A0), [2024](https://velog.io/@su5468/%EB%B8%94%EB%A1%9C%EA%B7%B8-%EB%A7%88%EC%9D%B4%EA%B7%B8%EB%A0%88%EC%9D%B4%EC%85%98-%EB%82%98%EB%8A%94-%EC%99%9C-%EA%B9%83%ED%97%88%EB%B8%8C-%EB%B8%94%EB%A1%9C%EA%B7%B8%EC%97%90%EC%84%9C-%EB%B2%A8%EB%A1%9C%EA%B7%B8%EB%A1%9C-%EC%9D%B4%EC%82%AC%EC%99%94%EB%8A%94%EA%B0%80), 사용자).
- **단점**: velog에서는 글 90개를 옮긴 사용자의 글이 스팸으로 오인되어 비공개가 됐다가 한 달 넘게 지나 복구됐다([사용자](https://github.com/velopert/velog-client/issues/700), 2026-11). 티스토리를 떠난 이유는 본문 강제 광고였다. 다만 Astro로 옮긴 뒤에는 빠르게 발행하기 불편하고 배포·이미지 경로를 직접 챙겨야 한다고 했다([사용자](https://blog.kimji.one/posts/2026-03-28-moving-tistory-to-astro-review/), 2026-03).

### 후기에서 반복된 요구

| 요구 | 근거 | Studio의 현재 상태 |
|---|---|---|
| 터미널과 Git 없이 발행 | Astro Editor #360, Sveltia·티스토리 후기 | 구현됨. 새 글은 4.1 때문에 실패 |
| 실제 페이지로 확인 | Pages CMS #190, Sveltia 5.26.0 | 본문만 표시 |
| 작은 수정도 빨리 반영 | [Tedium의 자체 CMS](https://tedium.co/2026/12/06/tedium-red-custom-cms-astro-platform/)(사용자, 2026-12): 작은 수정에도 최대 5분 걸린 배포가 만든 이유 중 하나 | PR 검사와 배포를 합쳐 약 7분 |
| 다른 도구가 바꾼 내용 확인 | Astro Editor #402 | 표시하지 않고 기록도 남지 않음 |
| 발행 전 빠뜨린 것 점검 | Astro Editor #403, Morrisson | 형식·링크·이미지 존재만 검사 |
| 쓰는 글의 상태 | Astro Editor #405와 2026-01 후기 | 초안 여부만 표시 |
| 이미지·위키링크 문법 | Obsidian 후기 | 해결됨 |

## 4. 우리 프로젝트에서 확인한 문제 (실행)

### 4.1 새 공개 글을 발행할 수 없다

- `test2` 발행은 로컬 검사와 빌드를 통과한 뒤 [GitHub 검사](https://github.com/guseoh/guseoh.github.io/actions/runs/52245612932)에서 실패했다. 61개 중 1개가 "홈의 글은 6개"를 기대했는데 7개였다.
- 같은 고정값이 지금 `main`의 `tests/e2e/navigation.spec.ts` 105행에 있다. JPA 글 수 2개(118·122행)도 고정이라 새 JPA 글은 여기서도 걸린다.
- Studio가 로컬에서 돌리는 `verify`는 글 검사와 빌드만 하므로 미리 알 수 없다. 실패 안내는 글을 고치라고 하지만 글의 문제가 아니다.

실패한 뒤의 상태도 실제와 어긋난다.

- 초안 표시를 병합 뒤가 아니라 **푸시 직후** 지운다(`src/server/publish.ts`의 `#push` → `#clearDraft`). 그래서 발행되지 않은 `test2`가 목록에서 공개 글로 보인다.
- 실패 화면의 "기록 지우기"는 Studio의 기록만 지운다. [PR #152](https://github.com/guseoh/guseoh.github.io/pull/152)와 브랜치는 공개된 채 남아 있다. 다시 발행하면 브랜치 이름에 새 시각이 붙어 PR이 하나 더 생긴다(코드로 확인).

### 4.2 외부 변경이 직전 글을 지운다

저장이 끝난 상태에서 다른 프로그램이 파일을 바꾸는 상황을 실제 코드(`DocumentSession`, `PostStore`, `SnapshotStore`)로 재현했다.

1. v1 → v2 → v3을 이어서 저장한다.
2. 외부 프로그램이 파일을 덮어쓴다.
3. 화면은 외부 내용으로 바뀌고 상태는 계속 "저장됨"이다. 알림은 없다.
4. 이어서 저장한 뒤 저장 기록에는 `v0`과 외부 내용만 있다. **v3은 없다.**

저장 기록은 덮어쓰기 **전** 내용을 2분 간격으로 남기므로, Studio가 마지막으로 쓴 내용은 빠질 수 있다. 외부 내용을 불러올 때는 실행 취소 기록에도 넣지 않는다(`src/web/editor.ts`의 `replace`). `git pull`이나 코딩 에이전트가 같은 글을 고칠 때 생긴다.

### 4.3 그 밖의 확인

| 항목 | 확인한 내용 |
|---|---|
| 발행하지 않은 수정 | 초안이 아닌 화면 점검용 글 `02-code-and-table.md`에 로컬 수정이 있지만 목록에서는 알 수 없다 |
| 글 삭제·이름 변경 | 기능이 없다. 시험용 글을 지우려면 탐색기를 열어야 한다 |
| 실제 페이지 | 발행 전에 사이트를 빌드하지만 확인 화면이 뜨기 전에 결과를 지운다. Mermaid는 코드로 보인다 |
| 이미지 설명 | 쓰고 있는 초안에 `1`, `2`, `3`, `alt text` 같은 설명이 있지만 검사를 통과한다 |
| 발행 시간 | 성공한 PR 검사 7회의 중앙값 184초, 배포 6회의 중앙값 250초. 배포 안에서 같은 검사를 다시 하는 시간의 중앙값이 169초다 |
| 현재 테스트 | 타입 검사 통과, 단위 테스트 126개 중 125개 통과, 1개 건너뜀 |

## 5. 우선순위별 개선안

크기는 바꿀 범위다. S는 파일 한두 개, M은 서버와 화면, L은 새로운 구조가 필요한 일이다.

### P0 — 지금 막혀 있거나 글을 잃는 문제

2026-12-28에 네 가지 모두 고쳤다. 1번은 블로그 저장소의 `tests/e2e/navigation.spec.ts`에 있으며, 그 변경이 블로그 `main`에 들어가야 새 글 발행이 풀린다.

| # | 할 일 | 저장소 | 크기 | 완료 기준 |
|---|---|---|---|---|
| 1 | E2E의 고정된 글 수를 실제 공개 글에서 계산하거나 고정된 시험용 글로 바꾸기 | 블로그 | S | 공개 글을 하나 더해도(JPA 포함) `test:e2e`가 통과 |
| 2 | 외부 내용을 불러오기 전에 직전 글을 저장 기록에 남기고, "다른 프로그램이 바꿨습니다"와 비교·되돌리기 보여 주기 | Studio | S~M | 4.2를 재현해도 v3이 기록에 있고 한 번에 되돌아감 |
| 3 | 초안 표시는 병합된 뒤에 지우기 | Studio | S | 검사 실패·PR 닫힘 뒤에도 초안으로 남음 |
| 4 | "기록 지우기" 때 열린 PR을 닫고 브랜치를 지울지 묻기. 실패한 검사 단계 이름 보여 주기 | Studio | M | 남는 PR이 없고, 글 문제인지 블로그 테스트 문제인지 구분됨 |

남아 있는 PR #152를 닫을지는 직접 정해야 한다.

### P1 — 매일 쓰는 흐름

| # | 할 일 | 저장소 | 크기 | 완료 기준 |
|---|---|---|---|---|
| 5 | 목록에 "발행하지 않은 수정"과 "발행 실패" 표시. 상태를 손으로 관리하지 않고 `origin/main`과 비교해 계산 | Studio | M | `02-code-and-table.md` 같은 글이 바로 보임 |
| 6 | 한 번도 발행하지 않은 글의 삭제(휴지통)와 이름 변경. 발행한 글은 주소가 바뀌므로 막기 | Studio | M | 삭제한 글과 전용 이미지를 되돌릴 수 있음 |
| 7 | 발행 전 점검을 경고로 추가: 의미 없는 이미지 설명, 남은 `TODO`, 내용이 빈 소제목. 규칙은 블로그의 `studio-check`에 두기 | 블로그 | S | 4.3의 의미 없는 설명 4개를 잡고 발행은 막지 않음 |

### P2 — 경쟁 서비스와의 차이

| # | 할 일 | 저장소 | 크기 | 완료 기준 |
|---|---|---|---|---|
| 8 | 발행 확인 화면에 "실제 페이지 보기". 이미 만든 빌드 결과를 승인하거나 그만둘 때까지 두고, 별도 포트에서 열기 | Studio | M | 실제 레이아웃과 Mermaid를 발행 전에 확인. 평소 메모리는 그대로 |
| 9 | 배포할 때 병합 결과가 PR에서 검증한 내용과 같으면 재검사 생략 | 블로그 | M | 발행 시간이 2분 30초 안팎 줄고, 다르면 기존대로 검사 |

8번은 개발 서버를 계속 켜지 않으므로 가벼움 원칙과 맞는다. 9번은 검사를 없애는 것이 아니라 같은 내용을 두 번 검사하지 않는 것이다.

### P3 — 필요해지면

- 본문 전체 검색: 목록 검색은 제목·경로·카테고리만 본다. 글이 늘어 찾기 어려워지면 추가한다.
- 문서 끝 아래로 스크롤: Astro Editor에도 [요청](https://github.com/dannysmith/astro-editor/issues/431)이 있다. 작은 편의 기능이다.
- 한국어 맞춤법: Astro Editor의 검사는 영어만 지원한다. 글을 외부로 보내지 않는 한국어 검사기를 찾기 전까지 보류한다.
- README의 메모리 표 다시 재기: 지금 표는 이전 미리보기를 Linux에서 잰 값이다. P2까지 끝난 뒤 Windows에서 잰다.

### 하지 않을 것

WYSIWYG, 모바일 편집, 여러 사용자, 데이터베이스, 다른 정적 사이트 지원, AI 글쓰기는 계속 제외한다. 경쟁 서비스가 갖췄지만 이 블로그에서 막힌 적이 없다. Sveltia 후기처럼 도구를 만드는 일이 글쓰기를 대신하는 것이 더 큰 위험이다.

### 권하는 순서

1 → 2 → 3·4를 먼저 끝내고 **실제 글 두 편을 발행한다**(설계 9장의 중단 기준). 거기서 막힌 것을 기준으로 P1의 순서를 다시 정한다.

## 6. 사전 조사에서 바로잡을 내용

| 사전 조사 | 지금 |
|---|---|
| Sveltia는 미리보기 템플릿을 따로 작성해야 함 | 5.26.0부터 실제 페이지 미리보기 지원 |
| Pages CMS는 미리보기 요청이 열려 있음 | 3.10.0에서 완료. 실시간 미리보기와 배포 상태는 유료 |
| Studio가 Astro 개발 서버를 그대로 보여 줌 | `render` 명령으로 본문만 표시 |
| 설계 문서 상태가 "구현은 시작하지 않았다" | 1A부터 3단계까지 병합됨 |

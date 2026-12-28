# Developer Publishing Studio

[guseoh.github.io](https://guseoh.github.io/)의 글을 쓰고, 실제 화면으로 확인하고, 발행하는 가벼운 전용 편집기.

지금은 **1A 단계**입니다. 글을 열어 고치고 미리 볼 수 있습니다. 새 글 만들기, 글 정보 폼, 단축키·스니펫, 이미지 붙여넣기는 1B, 발행은 2단계에서 추가합니다.

## 실행

Node.js 22.18 이상이 필요합니다. 블로그 저장소에는 `studio.config.json`이 있어야 하고, `npm ci`가 되어 있어야 합니다.

```bash
npm ci
```

```bash
npm start -- ../guseoh.github.io
```

처음 한 번만 폴더를 지정합니다. 다음부터는 `npm start`만 실행하면 같은 블로그가 열립니다. 처음 열 때는 실행할 명령을 보여 주고 허락을 받습니다.

## 동작

- **저장**: 입력을 멈추고 1초 뒤 자동으로 저장합니다. 고치지 않은 줄은 줄바꿈 문자까지 그대로 둡니다.
- **충돌**: 다른 프로그램이 같은 글을 바꾸면 덮어쓰지 않고 비교 화면을 보여 줍니다.
- **기록**: 덮어쓰기 전 내용을 글마다 50개까지 블로그 밖에 보관합니다. Windows는 `%LOCALAPPDATA%\DeveloperPublishingStudio`입니다.
- **미리보기**: 블로그의 Astro 개발 서버를 그대로 보여 줍니다. 이미 실행 중이면 그 서버를 쓰고, Studio가 시작한 서버만 끝낼 때 함께 종료합니다. 편집기와 미리보기 사이의 선이 청록색이면 최신, 회색이면 저장 전, 주황색이면 최신이 아닙니다.
- **문제 목록**: 블로그의 검사 명령 결과를 보여 줍니다. 규칙은 블로그 저장소에만 있습니다.

## 개발

| 명령 | 내용 |
|---|---|
| `npm run typecheck` | 타입 검사 |
| `npm test` | 서버와 저장 로직 |
| `npm run test:e2e` | 브라우저 테스트. 처음에는 `npx playwright install chromium`이 필요합니다 |
| `npm run test:blog` | 실제 블로그로 원문 보존과 명령 연결 확인. 위치는 `BLOG_DIR`로 바꿀 수 있습니다 |

`STUDIO_DEBUG=1`을 설정하면 Astro 개발 서버의 로그가 터미널에 나옵니다.

설계는 블로그 저장소의 [design.md](https://github.com/guseoh/guseoh.github.io/blob/main/docs/studio/design.md)에 있습니다.

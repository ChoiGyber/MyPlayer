# MyPlayer 작업기억

마지막 갱신: 2026-12-24

## 읽는 법 (시작할 때는 시작점만)

- 시작할 때: `sed -n "1,/^## 지도/p" _round/SESSION_STATE.md`만 읽는다.
- 필요한 항목만 찾는다: `grep -n -A12 "^### T01" _round/SESSION_STATE.md`, `grep -n "키워드" _round/SESSION_STATE.md`
- 분류: T 할 일, H 한 일, R 저장소, B 빌드와 환경, D 사용자 결정 대기, P 사용자가 정한 방향, W 지켜보는 것, U 확인하지 못한 것, M 작업 방식
- 공개 저장소이므로 이메일, 사용자 폴더 경로, Mac 접속 정보, 키와 비밀번호는 이 파일에 적지 않는다.

## 시작점 (2026-12-24)

- 상태: #5(앱 내 업데이트)는 PR #9(브랜치 `feat/5-in-app-update`)로 병합한다. 병합 여부는 `gh pr view 9`로 확인한다. 릴리즈와 태그는 아직 없다.
- 1순위: PR #9가 열려 있으면 병합(T01의 3번부터), 병합되었으면 첫 릴리즈(T02)
- 서명용 개인 키는 `~/.tauri/myplayer-update.key`에 있다. 내용은 읽지 않는다.
- 그다음: #6 앱 안에서 문제 신고(T03)
- 알아 둘 것: 커밋 전에 `node scripts/check-upload.mjs origin/main`을 실행한다(P01). macOS 작업은 사용자의 Mac에서 한다(P03).

## 지도

**T 할 일·진행 중**
- T01 #5 공개 키 등록부터 PR #9 병합까지
- T02 첫 릴리즈(버전, 태그, macOS 공증, 초안, 공개)
- T03 #6 앱 안에서 문제 신고
- T04 병합이 끝난 작업 폴더와 브랜치 정리
- T05 창이 작을 때 최근 파일과 자막 목록이 가려지는 문제

**H 한 일 기록**
- H01 (끝) #1 플레이어 보안 강화
- H02 (끝) #2 macOS와 Linux 지원
- H03 (끝) #3 릴리즈 빌드와 업로드 검사
- H04 #5 업데이트 기능 구현과 시험 결과

**R 저장소**
- R01 브랜치, 이슈, PR 규칙
- R02 주요 파일 위치

**B 빌드·환경**
- B01 로컬 실행과 검사 명령
- B02 macOS 빌드와 검증
- B03 GitHub Actions 구성

**D 사용자 결정·작업 대기**
- D01 (끝) 업데이트 서명 키 생성
- D02 macOS 공증 정보 등록

**P 사용자가 정한 방향**
- P01 보안과 공개 파일 검토
- P02 릴리즈는 항상 Windows, macOS, Linux
- P03 macOS는 GitHub 서버 대신 사용자의 Mac
- P04 업데이트, 라이선스, mpv 배포 방식

**W 지켜보는 것**
- W01 업데이트 창이 한 번 닫혀 있던 현상
- W02 Linux CI의 패키지 설치 정지

**U 실제로 확인하지 못한 것**
- U01 첫 릴리즈에서 확인할 항목
- U02 화면과 기기에서 확인할 항목

**M 작업 방식 메모**
- M01 도구를 쓸 때 주의할 점

## 본문

## T 할 일·진행 중

### T01
#5 공개 키 등록부터 PR #9 병합까지

1. (끝) `~/.tauri/myplayer-update.key.pub`의 내용만 읽어 `src-tauri/tauri.conf.json`의 `plugins.updater.pubkey`에 넣는다.
2. (끝) 업로드 검사와 Rust 테스트를 실행하고 커밋, push한 뒤 CI 결과를 확인한다.
3. PR #9의 본문에서 병합 금지 안내를 지우고 초안 상태를 해제한다. 이슈 #5의 상태 라벨을 `status:review`로 바꾼다.
4. 사용자의 승인을 받은 뒤 merge commit으로 병합하고, main의 CI를 확인한 다음 #5를 닫는다.
5. main의 CI가 실패하면 로그를 먼저 확인한다. 설치 단계의 정지(W02)처럼 일시적인 장애이면 다시 실행하고, 코드 문제이면 merge commit을 `git revert -m 1`로 되돌린다.

### T02
첫 릴리즈. #5를 병합한 뒤 진행한다.

1. 버전을 갱신하고 `node scripts/check-version.mjs`로 확인한다. 현재 버전은 0.0.1이다.
2. `CHANGELOG.md`에 `## X.Y.Z` 항목을 추가한다. 이 내용이 릴리즈 설명과 앱의 업데이트 창에 표시된다.
3. main에 `vX.Y.Z` 태그를 push하면 `release.yml`이 Windows와 Linux 파일을 만든다.
4. 같은 커밋에서 Mac의 `scripts/build-macos.sh`로 서명과 공증을 받은 파일을 만든다. D02가 먼저 필요하다.
5. `node scripts/draft-release.mjs vX.Y.Z <macOS 파일 폴더> --check`로 확인한 뒤, `--check` 없이 실행하는 것은 사용자가 직접 한다(서명 키 비밀번호 입력).
6. 초안의 파일을 내려받아 설치와 실행을 확인한다. 공개는 사용자가 직접 한다.

### T03
#6 앱 안에서 문제 신고(`status:open`, 아직 착수하지 않음)

- 버튼을 누르면 앱 버전과 운영체제 정보가 채워진 GitHub 이슈 작성 화면을 브라우저로 연다. 제출은 사용자가 직접 한다.
- 토큰, 파일 이름, 폴더 경로, 사용자 이름, 재생 기록은 넣지 않는다. 개인정보가 없는 것을 테스트로 확인한다.
- 열 수 있는 주소는 이 저장소로 제한한다. `update.rs`의 `open_release_page`가 고정 주소만 여는 방식을 참고한다.
- 이슈 양식과 `SECURITY.md`를 추가한다.

### T04
병합이 끝난 작업 폴더 정리. 아직 사용자에게 묻지 않았다.

- `.issue/worktrees/3-release-pipeline`과 로컬 브랜치 `feat/3-release-pipeline`
- 원격 브랜치 `feat/1-player-security-hardening`, `feat/2-macos-linux-support`, `feat/3-release-pipeline`

### T05
창이 작을 때 최근 파일과 자막 목록이 가려지는 문제. 이슈는 아직 등록하지 않았다.

- 최소 창 크기(1100×760)에서는 두 목록이 영상 영역 아래로 배치되는데, 고정된 재생 조작부에 가려지고 화면을 스크롤할 수 없다.
- 기본 창 크기(1440×920)에서는 정상이다. #5 이전부터 있던 문제이다.

## H 한 일 기록

### H01
#1 플레이어 보안 강화. 2026-12-24에 병합했다. mpv 실행 옵션 제한, IPC 상대 확인, CSP, Tauri 권한 축소, 자막 형식과 크기 제한, `.gitignore` 보완을 포함한다. 자세한 결과는 이슈 #1의 리포트에 있다.

### H02
#2 macOS와 Linux 지원. 2026-12-24에 병합했다. macOS와 Linux는 시스템에 설치된 mpv를 정해진 경로에서만 찾아 사용한다.

### H03
#3 릴리즈 빌드와 업로드 검사. 2026-12-24에 PR #8로 병합했다(main `e9b18de`). 비밀 키, 개인정보, 의존성 취약점 검사와 설치 파일 시험을 포함한다.

### H04
#5 업데이트 기능 구현과 시험 결과

- 시험용 앱을 두 버전으로 만들어 Windows, macOS(Apple Silicon), Linux AppImage에서 실제 업데이트를 확인했다(`03a53b2`, Actions run 51515319672).
- 변조된 파일과 버전을 속인 파일은 거부했고, 업데이트 후 설정, 최근 파일, 재생 기록이 유지되었다.
- 병합 전 검토에서 나온 문제를 `23195d1`에서 고쳤다. 업데이트 창을 닫으면 설치하지 않고 기다리며, 창이 열려 있으면 재생 단축키를 막는다. Windows에서는 앱이 강제로 종료되어도 mpv가 함께 끝난다.
- 고친 뒤 같은 시험에 연결 실패, 최신 버전, 멈춘 내려받기, 설치되지 않은 복사본을 추가하여 다시 확인했다(`f43af3f`, Actions run 51562441758). 결과는 리포트에 있다.
- 리포트: https://github.com/ChoiGyber/MyPlayer/issues/5#issuecomment-8021979449
- 릴리즈가 없는 동안 앱에 "확인하지 못했습니다" 안내가 나오는 것은 정상이다.

## R 저장소

### R01
- 이슈 하나에 작업 폴더 하나, PR 하나를 사용한다. 작업 폴더는 `.issue/worktrees/<번호>-<이름>`에 만든다.
- 병합은 merge commit으로 한다. PR 본문에 `Closes #N`을 쓰지 않고, main 확인이 끝난 뒤 이슈를 닫는다.
- 커밋 작성자는 GitHub noreply 주소를 사용한다. 저장소의 로컬 git 설정에 들어 있다.

### R02
- 업데이트: `src-tauri/src/update.rs`, `src/update.ts`, `scripts/test-update.mjs`, `scripts/update-signature.mjs`
- mpv 실행과 통신: `src-tauri/src/mpv.rs`
- 설정, 재생 기록, 자막: `src-tauri/src/media.rs`
- 릴리즈: `scripts/draft-release.mjs`, `scripts/build-macos.sh`, `.github/workflows/release.yml`
- 검사: `scripts/check-upload.mjs`, `scripts/check-artifacts.mjs`, `scripts/check-version.mjs`

## B 빌드·환경

### B01
- 실행: `npm run tauri dev`. Windows는 git에서 제외된 `tools/mpv`의 mpv를 사용한다.
- 화면 코드 검사: `npx tsc --noEmit`
- Rust 검사: `src-tauri`에서 `cargo fmt --check`, `cargo test`
- 실제 mpv 조작 시험: `MYPLAYER_TEST_MPV=<mpv 경로> cargo test -- --ignored`
- 작업 폴더마다 다시 빌드하지 않도록 `CARGO_TARGET_DIR`을 메인 폴더의 `src-tauri/target/issue-1`로 지정했다.

### B02
- 접속 정보는 이 파일이 아니라 Claude 프로젝트 메모리(`macos-uses-own-mac`)에 있다.
- 검증은 `scripts/verify-macos.sh`, 배포 파일 생성은 `scripts/build-macos.sh`, 배포하지 않는 시험 파일은 `--unsigned`를 붙인다.
- 빌드 중 SSH 연결이 끊긴 적이 있다. `nohup caffeinate`로 분리해서 실행하고 종료 코드와 로그를 파일로 확인한다.

### B03
- `ci.yml`: 보안 검사와 Windows, Linux 테스트를 모든 브랜치에서 실행한다.
- `release.yml`: `v*` 태그와 `release-test/**` 브랜치에서 설치 파일을 만들고 설치, 실행, 업데이트를 시험한다. 시험이 끝난 `release-test/**` 원격 브랜치는 지운다.
- GitHub Actions에는 읽기 권한만 있고 서명용 키를 넣지 않는다.

## D 사용자 결정·작업 대기

### D01
업데이트 서명 키 생성. 2026-12-24에 사용자가 만들었고, 공개 키(ID `54F56D8C802FEAA3`)를 앱 설정에 넣었다. 비밀번호로 실제 서명이 되는지는 첫 릴리즈(T02)에서 확인한다. 만들 때 사용한 명령은 다음과 같다.

```powershell
cd .issue\worktrees\5-in-app-update
node node_modules\@tauri-apps\cli\tauri.js signer generate -w "$HOME\.tauri\myplayer-update.key"
```

- 비밀번호와 개인 키의 내용은 채팅에 입력하지 않는다.
- 키 파일과 비밀번호를 다른 곳에도 백업한다. 잃어버리면 기존 사용자에게 업데이트를 보낼 수 없다.

### D02
macOS 공증 정보 등록. 사용자가 Mac의 터미널에서 `xcrun notarytool store-credentials myplayer-notary`를 직접 실행한다. 안내했으나 완료 여부는 확인하지 않았다. 첫 릴리즈(T02) 전에 필요하다.

## P 사용자가 정한 방향

### P01
항상 플레이어 보안을 기본으로 고려한다. GitHub에 올리는 파일을 검토하고, 키와 개인정보가 올라가지 않는지 확인한다. 커밋 전에 `node scripts/check-upload.mjs origin/main`을 실행한다.

### P02
릴리즈는 항상 Windows, macOS, Linux를 모두 제공한다. 하나라도 빠지면 `draft-release.mjs`가 초안을 만들지 않는다.

### P03
macOS 작업은 GitHub 서버 대신 사용자의 Mac에서 한다. 공개 저장소이므로 이 Mac을 self-hosted runner로 등록하지 않는다. 외부 PR의 코드가 실행될 수 있기 때문이다.

### P04
- 앱 안에 업데이트 버튼을 제공한다. 시작할 때 자동 확인은 첫 실행 화면에서 묻고, 동의하기 전에는 꺼 둔다.
- 업데이트 서명용 개인 키는 사용자의 PC에만 보관한다.
- 라이선스는 MIT이다. Windows 설치 파일에 포함되는 mpv는 GPL 고지를 함께 넣는다.
- macOS 배포 파일은 Developer ID 서명과 공증을 받는다.

## W 지켜보는 것

### W01
화면 점검 중 업데이트 창이 한 번 닫혀 있었다. 이후 6번은 정상이었고 원인은 확인하지 못했다. 다시 나타나면 `src/update.ts`의 창 닫기 처리를 확인한다.

### W02
main CI의 Linux 패키지 설치 단계가 25분 동안 멈춘 적이 한 번 있다. 취소하고 다시 실행하여 통과했다.

## U 실제로 확인하지 못한 것

### U01
첫 릴리즈(T02)에서 확인한다.

- macOS 서명과 공증
- 실제 태그로 만든 릴리즈 초안과 내려받은 설치 파일의 설치, 실행
- 실제 릴리즈를 통한 이전 버전에서 새 버전으로의 업데이트(두 번째 릴리즈부터 가능)

### U02
- macOS에서 mpv 실행 중 업데이트(시험할 때 Mac에 mpv가 설치되어 있지 않았다)
- 내려받기 페이지 버튼을 눌렀을 때 실제 브라우저가 열리는 것
- Intel Mac에서의 실행
- 파일 열기 창, 전체 화면, 창 끌기
- macOS와 Linux에서 영상 창과 자막 화면 조작, Mac의 Cmd+Q 종료

## M 작업 방식 메모

### M01
- Bash 출력이 "Cut"으로 잘리면 Read의 `offset`과 `limit`를 사용한다.
- Git Bash에서 `git show origin/main:.gitignore`처럼 콜론이 들어간 인자는 `MSYS_NO_PATHCONV=1`을 붙인다.
- `test-update.mjs`의 `frontendDist`는 상대 경로로 지정한다. Windows 절대 경로는 URL로 해석된다.
- UTF-16은 `Buffer.toString('utf16le')` 대신 `TextDecoder('utf-16le')`로 해석한다. 앞의 방식은 Node를 비정상 종료시킨 적이 있다.

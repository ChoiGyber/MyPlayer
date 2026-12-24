# MyPlayer

mpv 기반 데스크톱 미디어 플레이어. Tauri 2 + Vite + TypeScript로 만들었습니다.

## 기술 스택

- **Frontend**: Vite 8, TypeScript 6, Vanilla TS
- **Backend**: Rust (Tauri 2.13)
- **Player Core**: mpv (외부 바이너리)

## 요구 사항

- Node.js 18+
- Rust (`rustup`, edition 2021, 1.94 이상)
- mpv — 운영체제별 준비 방법은 [mpv 준비](#mpv-준비) 참고
- Linux: [Tauri 시스템 의존성](https://v2.tauri.app/start/prerequisites/#linux) (`libwebkit2gtk-4.1-dev` 등)

## 개발

```bash
npm install
npm run tauri dev
```

## 빌드

```bash
npm run tauri build
```

## 프로젝트 구조

```
src/                Vite + TypeScript 프론트엔드
src-tauri/
  src/
    lib.rs          Tauri 엔트리, invoke_handler 등록
    media.rs        파일 처리, 자막, 최근 파일, 설정
    mpv.rs          mpv 프로세스/IPC 제어
    update.rs       업데이트 확인, 서명 검증, 설치
    browser.rs      내려받기 페이지와 신고 화면 열기
  tauri.conf.json   윈도우/번들 설정
  tauri.windows.conf.json  Windows 번들에 포함할 mpv 파일
tools/              Windows용 mpv 바이너리 (gitignored)
```

## mpv 준비

| 운영체제 | 준비 방법 |
| --- | --- |
| Windows | Git Bash에서 `scripts/fetch-mpv.sh` 실행 (고정된 버전을 받아 해시를 확인하고 `tools/mpv/`에 저장) |
| macOS | `brew install mpv` |
| Linux | 배포판의 패키지 관리자로 설치 (예: `sudo apt install mpv`) |

Windows 빌드에는 `tools/mpv/`의 파일이 함께 포함됩니다. `tools/` 디렉토리는 `.gitignore`에 포함되어 있습니다.
macOS와 Linux에서는 시스템에 설치된 mpv를 사용하며, 패키지 관리자가 설치하는 경로에서만 찾습니다.

## 데이터 저장 위치

| 운영체제 | 위치 |
| --- | --- |
| Windows | 실행 파일 옆 `MyPlayerData` (쓸 수 없으면 `%APPDATA%\com.myplayer.app`) |
| macOS | `~/Library/Application Support/com.myplayer.app` |
| Linux | `~/.local/share/com.myplayer.app` |

최근 파일 경로와 재생 위치가 저장되므로, 앱 폴더를 공유할 때 `MyPlayerData`를 포함하지 마세요.

## 테스트

```bash
cd src-tauri
cargo test                                          # 단위 테스트
MYPLAYER_TEST_MPV=<mpv 경로> cargo test -- --ignored  # 실제 mpv 조작 테스트
```

GitHub Actions가 Windows와 Linux에서 위 테스트와 앱 실행 확인(`scripts/smoke-test.mjs`)을 수행합니다.
macOS에서는 Mac에서 `scripts/verify-macos.sh`를 실행하여 같은 항목을 확인합니다.

## 릴리즈

세 운영체제용 파일이 모두 준비되어야 릴리즈 초안이 만들어집니다.

1. `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`의 버전을 같게 올리고, `CHANGELOG.md`에 변경 내용을 적어 `main`에 병합합니다.
2. `vX.Y.Z` 태그를 올립니다. GitHub Actions가 검사를 거쳐 Windows와 Linux용 설치 파일을 만듭니다.
3. Mac에서 같은 태그를 받아 `scripts/build-macos.sh`를 실행합니다. 서명과 Apple 공증을 받은 파일이 `dist-release/`에 생깁니다.
4. 업데이트 서명 키가 있는 PC에서 `node scripts/draft-release.mjs vX.Y.Z <macOS 파일 폴더>`로 초안을 만들고, 내용을 확인한 뒤 GitHub에서 공개합니다.

`release-test/`로 시작하는 브랜치를 올리면 태그 없이 2번 과정을 시험할 수 있습니다.

### 앱 안의 업데이트

앱의 업데이트 버튼은 가장 최근에 공개한 릴리즈의 `latest.json`을 확인합니다. 앱에 들어 있는 공개 키로 파일의 서명과 버전을 확인하고, 맞지 않으면 설치하지 않습니다.

| 설치 방식 | 업데이트 |
| --- | --- |
| Windows 설치 파일, macOS 앱, Linux AppImage | 앱 안에서 설치 |
| Linux deb, 직접 복사한 폴더 | 새 버전 안내 후 내려받기 페이지 열기 |

- 내려받는 동안 업데이트 창을 닫으면 설치하지 않고 기다립니다. 창을 다시 열어 설치를 시작합니다.
- 서명용 개인 키는 `~/.tauri/myplayer-update.key`에 보관하며, 저장소와 GitHub Secrets에 올리지 않습니다.
- 개인 키를 잃어버리면 기존 사용자에게 업데이트를 보낼 수 없으므로 안전한 곳에 백업합니다.
- `node scripts/test-update.mjs`는 시험용 앱으로 이전 버전에서 새 버전으로의 업데이트를 확인합니다.

Windows 설치 파일에는 코드 서명이 없어 처음 실행할 때 SmartScreen 경고가 나올 수 있습니다. 릴리즈에 포함된 `SHA256SUMS.txt`로 파일을 확인하세요.

## 문제 신고

앱의 '문제 신고' 버튼을 누르면 앱 버전과 운영체제가 채워진 [GitHub 신고 화면](https://github.com/ChoiGyber/MyPlayer/issues/new?template=bug_report.yml)이 브라우저에서 열립니다. 내용을 확인한 뒤 직접 제출하며, 앱은 파일 이름이나 폴더 경로를 넣지 않습니다.

보안 취약점은 공개 이슈로 등록하지 말고 [SECURITY.md](SECURITY.md)의 방법으로 알려 주세요.

## 라이선스

MyPlayer는 [MIT 라이선스](LICENSE)로 배포합니다.
Windows 설치 파일에는 별도 프로그램인 mpv가 포함되며, mpv에는 [GPL 2.0 이상](licenses/mpv/LICENSE.GPL)이 적용됩니다. 버전과 소스 코드 위치는 [NOTICE](licenses/mpv/NOTICE.txt)에 있습니다.

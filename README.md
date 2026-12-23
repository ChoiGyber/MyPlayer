# MyPlayer

mpv 기반 데스크톱 미디어 플레이어. Tauri 2 + Vite + TypeScript로 만들었습니다.

## 기술 스택

- **Frontend**: Vite 8, TypeScript 6, Vanilla TS
- **Backend**: Rust (Tauri 2.10)
- **Player Core**: mpv (외부 바이너리)

## 요구 사항

- Node.js 18+
- Rust (`rustup`, edition 2021, 1.77.2 이상)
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
  tauri.conf.json   윈도우/번들 설정
  tauri.windows.conf.json  Windows 번들에 포함할 mpv 파일
tools/              Windows용 mpv 바이너리 (gitignored)
```

## mpv 준비

| 운영체제 | 준비 방법 |
| --- | --- |
| Windows | [mpv 릴리즈](https://github.com/mpv-player/mpv/releases)의 `x86_64-pc-windows-msvc.zip`을 받아 `mpv.exe`와 DLL을 `tools/mpv/`에 복사 |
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

## 라이선스

미정.

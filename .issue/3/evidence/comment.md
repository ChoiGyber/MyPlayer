## 작업 요약

Windows, macOS, Linux용 설치 파일을 만들고 검사하는 절차를 추가했습니다. 세 운영체제용 파일이 모두 준비되어야 릴리즈 초안을 만들며, 공개는 관리자가 직접 합니다.

## 검증 결과

| 항목 | Windows | macOS | Linux |
| --- | --- | --- | --- |
| 설치 파일 | `x64-setup.exe` (22.8MB) | `universal.dmg` (7.5MB) | `amd64.AppImage` (78.3MB), `amd64.deb` (3.7MB) |
| 만드는 곳 | GitHub Actions | 직접 관리하는 Mac | GitHub Actions |
| 설치 후 실행 | 통과 | 앱 번들 실행 통과 | deb와 AppImage 모두 통과 |
| 개인정보와 키 검사 | 통과 | 통과 | 통과 |

- [Windows와 Linux 릴리즈 빌드 기록](https://github.com/ChoiGyber/MyPlayer/actions/runs/51459092228)
- 비밀 키 검사가 가짜 토큰을 차단하고, 전체 커밋 이력에서는 비밀 키가 발견되지 않았습니다.
- 의존성 검사에서 찾은 Rust 취약점 8건을 해결했습니다. npm과 Rust 모두 0건입니다.

## 변경 내용

- `.github/workflows/ci.yml`: 비밀 키, 개인정보, 의존성 취약점 검사 추가
- `.github/workflows/release.yml`: Windows와 Linux 설치 파일 생성 및 설치 시험. 읽기 권한만 사용
- `scripts/build-macos.sh`: Intel과 Apple Silicon을 모두 지원하는 dmg 생성, 서명, Apple 공증
- `scripts/draft-release.mjs`: 파일이 빠졌거나 커밋이 다르거나 공증되지 않았으면 릴리즈 초안 생성을 거부. `SHA256SUMS.txt` 첨부
- `scripts/fetch-mpv.sh`: mpv 버전과 해시 고정
- `LICENSE`: MIT. 포함된 mpv의 GPL 전문과 소스 위치는 `licenses/mpv/`에 추가

## 확인하지 않은 항목

- macOS 서명과 공증: 인증 정보를 등록한 뒤 첫 릴리즈에서 확인합니다. 이번 시험은 서명하지 않은 파일로 했습니다.
- 릴리즈 초안 생성: 실제 태그가 필요하므로 첫 릴리즈에서 확인합니다.
- Intel Mac에서의 실행
- Windows 설치 파일은 코드 서명이 없어 SmartScreen 경고가 나올 수 있습니다.
- Rust 의존성에 관리 중단 등의 참고 경고 14건이 남아 있습니다. 대부분 Tauri가 사용하는 패키지입니다.

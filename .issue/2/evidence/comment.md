## 작업 요약

macOS와 Linux에서도 mpv를 찾아 재생을 제어할 수 있게 했습니다. 두 운영체제에서는 시스템에 설치된 mpv를 사용하고, Windows는 기존처럼 앱에 포함된 mpv를 사용합니다.

## 검증 결과

커밋 `a54009f` 기준입니다.

| 항목 | Windows | macOS (Apple Silicon) | Linux |
| --- | --- | --- | --- |
| 빌드 | 통과 | 통과 | 통과 |
| 단위 테스트 | 7건 통과 | 6건 통과 | 6건 통과 |
| 실제 mpv 조작 (열기, 일시정지, 탐색, 볼륨, 배속) | 통과 | 통과 | 통과 |
| 앱 실행과 데이터 저장 | 통과 | 통과 | 통과 |
| 실행 환경 | GitHub Actions | 직접 관리하는 Mac | GitHub Actions |

[Windows와 Linux 실행 기록](https://github.com/ChoiGyber/MyPlayer/actions/runs/51375903208)

## 변경 내용

- `src-tauri/src/mpv.rs`: Windows는 named pipe, macOS와 Linux는 Unix socket으로 통신. mpv는 정해진 시스템 경로에서만 탐색
- `src-tauri/src/media.rs`: Windows는 `MyPlayerData`를 유지하고 쓸 수 없는 위치이면 사용자 데이터 폴더를 사용. macOS와 Linux는 사용자 데이터 폴더를 사용
- `src-tauri/tauri.windows.conf.json`: Windows 전용 mpv 번들 설정 분리
- `.github/workflows/ci.yml`, `scripts/`: 운영체제별 자동 검증
- `README.md`, `src/main.ts`: 운영체제별 준비 방법과 문구 수정

## 보안

- Windows 통신 통로는 예측할 수 없는 이름을 사용하고, 직접 실행한 mpv가 아니면 연결을 거부합니다.
- macOS와 Linux의 통신 통로와 재생 기록 폴더는 본인만 접근할 수 있습니다.
- 워크플로는 읽기 권한만 사용하고, 외부 액션과 mpv 파일은 해시로 고정했습니다.

## 확인하지 않은 항목

- macOS와 Linux에서 영상 창 표시, 파일 열기 창, 자막 표시, 이어보기를 화면에서 직접 조작하는 시험
- Intel Mac과 설치 파일(dmg, AppImage, deb) 형태의 실행 (#3에서 확인)
- Windows에서 쓸 수 없는 위치에 설치했을 때 사용자 데이터 폴더로 전환되는 동작의 실제 설치 시험

#1의 변경을 포함하므로 #4를 먼저 병합해야 합니다.

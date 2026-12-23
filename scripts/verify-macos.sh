#!/bin/bash
# Mac에서 CI와 같은 검증(단위 테스트, 실제 mpv 조작, 앱 실행)을 수행한다.
# 사용법: scripts/verify-macos.sh
# Homebrew로 설치한 mpv 대신 다른 mpv를 쓰려면 MYPLAYER_TEST_MPV에 경로를 지정한다.
set -euo pipefail

if [ "$(uname -s)" != Darwin ]; then
  echo "macOS에서만 실행할 수 있습니다." >&2
  exit 2
fi

cd "$(dirname "$0")/.."

npm ci
npm run build

(
  cd src-tauri
  cargo test --locked --lib -- --include-ignored
  cargo build --locked --features tauri/custom-protocol
)

node scripts/smoke-test.mjs src-tauri/target/debug/app

#!/bin/bash
# Mac에서 Intel과 Apple Silicon을 모두 지원하는 dmg와 업데이트용 파일을 만든다.
#
# 사용법:
#   scripts/build-macos.sh             서명과 Apple 공증을 받은 배포용 파일
#   scripts/build-macos.sh --unsigned  배포하지 않는 시험용 파일
#
# 공증 정보는 한 번만 키체인에 저장한다. 이 저장소나 환경 변수에는 넣지 않는다.
#   xcrun notarytool store-credentials myplayer-notary
set -euo pipefail

NOTARY_PROFILE=myplayer-notary
TARGET=universal-apple-darwin

if [ "$(uname -s)" != Darwin ]; then
  echo "macOS에서만 실행할 수 있습니다." >&2
  exit 2
fi

cd "$(dirname "$0")/.."

if [ "${1:-}" = --unsigned ]; then
  NOTARIZED=false
  export APPLE_SIGNING_IDENTITY=-
else
  NOTARIZED=true
  if [ -n "$(git status --porcelain)" ]; then
    echo "커밋하지 않은 변경이 있어 배포용 파일을 만들 수 없습니다." >&2
    exit 1
  fi
  APPLE_SIGNING_IDENTITY="$(security find-identity -v -p codesigning |
    awk '/Developer ID Application/ { print $2; exit }')"
  if [ -z "$APPLE_SIGNING_IDENTITY" ]; then
    echo "키체인에 Developer ID Application 인증서가 없습니다." >&2
    exit 1
  fi
  export APPLE_SIGNING_IDENTITY
  if ! xcrun notarytool history --keychain-profile "$NOTARY_PROFILE" > /dev/null; then
    echo "먼저 실행하세요: xcrun notarytool store-credentials $NOTARY_PROFILE" >&2
    exit 1
  fi
fi

VERSION="$(node scripts/check-version.mjs)"

# 실행 파일에 사용자 폴더 경로가 남지 않게 한다.
export RUSTFLAGS="--remap-path-prefix=$HOME=/build"
# Finder로 dmg 창을 꾸미는 단계를 건너뛴다.
export CI=true

rm -rf dist-release
mkdir dist-release
npm ci
npm run tauri -- build --target "$TARGET" -- --locked

BUNDLE="src-tauri/target/$TARGET/release/bundle"
APP="$BUNDLE/macos/MyPlayer.app"
BINARY="$APP/Contents/MacOS/MyPlayer"
DMG="dist-release/MyPlayer_${VERSION}_universal.dmg"
ARCHIVE="dist-release/MyPlayer_${VERSION}_universal.app.tar.gz"
cp "$BUNDLE"/dmg/*.dmg "$DMG"

for arch in x86_64 arm64; do
  if ! lipo -archs "$BINARY" | grep -qw "$arch"; then
    echo "실행 파일에 $arch가 없습니다." >&2
    exit 1
  fi
done
codesign --verify --deep --strict "$APP"
node scripts/check-artifacts.mjs "$APP"
node scripts/smoke-test.mjs "$BINARY"

if [ "$NOTARIZED" = true ]; then
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
  spctl --assess --type open --context context:primary-signature "$DMG"
  # dmg를 공증하면 안에 있는 앱도 공증되므로, 업데이트용 앱에도 공증 정보를 붙인다.
  xcrun stapler staple "$APP"
  spctl --assess --type execute "$APP"
fi

COPYFILE_DISABLE=1 tar -czf "$ARCHIVE" -C "$(dirname "$APP")" "$(basename "$APP")"

node -e '
const fs = require("fs");
const path = require("path");
const [commit, notarized, ...files] = process.argv.slice(1);
const sha256 = (file) => require("crypto").createHash("sha256").update(fs.readFileSync(file)).digest("hex");
fs.writeFileSync("dist-release/macos.json", JSON.stringify({
  commit,
  notarized: notarized === "true",
  files: Object.fromEntries(files.map((file) => [path.basename(file), sha256(file)])),
}, null, 2));
' "$(git rev-parse HEAD)" "$NOTARIZED" "$DMG" "$ARCHIVE"

echo "완료: dist-release (공증: $NOTARIZED)"

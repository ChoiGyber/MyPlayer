#!/bin/bash
# Windows 앱에 포함할 mpv를 tools/mpv에 내려받는다. 버전과 해시를 고정한다.
# 버전을 바꾸면 licenses/mpv/NOTICE.txt도 함께 수정한다.
set -euo pipefail

VERSION=v0.42.0
SHA256=8dd69cbab079086765fa5d873c09513b2834b85d146c1301718a757e8c0595ef
URL="https://github.com/mpv-player/mpv/releases/download/$VERSION/mpv-$VERSION-x86_64-pc-windows-msvc.zip"

cd "$(dirname "$0")/.."
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

curl -fsSL --retry 3 -o "$TEMP_DIR/mpv.zip" "$URL"
(cd "$TEMP_DIR" && echo "$SHA256 *mpv.zip" | sha256sum -c -)

rm -rf tools/mpv
mkdir -p tools/mpv
powershell -NoProfile -Command "Expand-Archive -LiteralPath '$(cygpath -w "$TEMP_DIR/mpv.zip")' -DestinationPath '$(cygpath -w "$PWD/tools/mpv")'"
ls tools/mpv

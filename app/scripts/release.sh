#!/bin/bash
# Builds every download file on one Linux computer:
#   release/HireMe-win-x64.exe            Windows, runs on a double-click
#   release/HireMe-mac-arm64.zip          Mac with an Apple chip
#   release/HireMe-mac-x64.zip            Mac with an Intel chip
#   release/HireMe-linux-x86_64.AppImage  Linux
set -euo pipefail
cd "$(dirname "$0")/.."

# A Mac app built on Linux has no signature, and a Mac with an Apple chip calls such an app "damaged".
# rcodesign adds a free ad-hoc signature: https://github.com/indygreg/apple-platform-rs/releases
RCODESIGN="${RCODESIGN:-rcodesign}"
if ! command -v "$RCODESIGN" >/dev/null; then
  echo "rcodesign was not found. Install it, or run: RCODESIGN=/path/to/rcodesign npm run release"
  exit 1
fi

npx tsc --noEmit
npx vite build
npx electron-builder --linux --win --mac --publish never

# Sign each Mac app, then make its zip again from the signed app. -y keeps the links inside the app as links.
for arch in arm64 x64; do
  dir=release/mac-$arch
  [ "$arch" = x64 ] && dir=release/mac
  "$RCODESIGN" sign "$dir/HireMe.app"
  (cd "$dir" && zip -r -y -q "../HireMe-mac-$arch.signed.zip" HireMe.app)
  mv -f "release/HireMe-mac-$arch.signed.zip" "release/HireMe-mac-$arch.zip"
done

ls -l release/HireMe-win-x64.exe release/HireMe-mac-arm64.zip release/HireMe-mac-x64.zip release/HireMe-linux-x86_64.AppImage

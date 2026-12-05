#!/usr/bin/env bash
# The local KakurAI programs: the page build, the relay and app/launcher.mjs with a Node runtime,
# packed as a Linux AppImage (x86_64, aarch64), a macOS app (arm64, x86_64; zip) and a Windows
# installer (x64; NSIS). Runs on Linux (CI: .github/workflows/desktop.yml).
#
#   app/build.sh payload            build/app/payload: page build, relay, launcher
#   app/build.sh linux|macos|windows|all
#
# Needs node, npm, pnpm (or npx), curl, rsvg-convert, icotool, png2icns, makensis, zip.
set -euo pipefail

# renovate: datasource=node-version depName=node
NODE_VERSION=26.14.0
APPIMAGETOOL_VERSION=1.9.1
APPIMAGETOOL_SHA256=ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0
APPIMAGE_RUNTIME_VERSION=20251108
runtime_sha256() {
  case "$1" in
    x86_64) echo 2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d ;;
    aarch64) echo 00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444 ;;
  esac
}

VERSION="${KAKURAI_VERSION:-0.0.0}"
VERSION="${VERSION#v}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/build/app"
PAYLOAD="$OUT/payload"
DL="$OUT/downloads"
DIST="$OUT/dist"
PNPM_PACKAGE="$(node -p "require('$ROOT/desktop/package.json').packageManager")"
pnpm_() { if command -v pnpm >/dev/null; then pnpm "$@"; else npx --yes "$PNPM_PACKAGE" "$@"; fi; }

mkdir -p "$DL" "$DIST"

# A download checked against its sha256 (Node's from its SHASUMS256.txt).
fetch() { # url file sha256
  local url="$1" file="$DL/$2" sum="$3"
  if [ ! -f "$file" ]; then
    curl -fsSL --retry 3 -o "$file.part" "$url"
    mv "$file.part" "$file"
  fi
  echo "$sum  $file" | sha256sum -c - >/dev/null
}
icon_png() { [ -f "$OUT/kakurai.png" ] || rsvg-convert -w 256 -h 256 "$ROOT/desktop/assets/logo.svg" -o "$OUT/kakurai.png"; }
node_sum() { # file name in Node's release
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" | awk -v f="$1" '$2 == f { print $1 }'
}
node_dist() { # name -> downloads/<name>, checked
  fetch "https://nodejs.org/dist/v$NODE_VERSION/$1" "$1" "$(node_sum "$1")"
}

payload() {
  rm -rf "$PAYLOAD" && mkdir -p "$PAYLOAD/relay"
  (cd "$ROOT/page" && npm ci --no-fund --no-audit)
  (cd "$ROOT/desktop" && pnpm_ install --frozen-lockfile)
  cp "$ROOT/page/node_modules/unkernel/THIRD-PARTY.md" "$ROOT/desktop/THIRD-PARTY.md"
  local dist="$ROOT/page/node_modules/unkernel/dist"
  (cd "$ROOT/desktop/web" && KW_KERNEL="$dist/unkernel.wasm" KW_GL="$dist" KW_VK="$dist" \
    KW_SERVED_DISTROS=kakurai KW_WISP=/wisp/ pnpm_ exec vite build)
  cp -R "$ROOT/desktop/web/.output" "$PAYLOAD/web"
  cp "$ROOT/page/serve.mjs" "$ROOT/page/oidc-token.mjs" "$ROOT/page/package.json" "$ROOT/page/package-lock.json" "$PAYLOAD/relay/"
  cp -R "$ROOT/page/preview" "$PAYLOAD/relay/preview"
  (cd "$PAYLOAD/relay" && npm ci --omit=dev --no-fund --no-audit && rm -rf node_modules/unkernel node_modules/@xterm package-lock.json \
    && find node_modules -type l ! -exec test -e {} \; -delete)
  cp "$ROOT/app/launcher.mjs" "$ROOT/app/kakurai.default.env" "$PAYLOAD/"
}

linux() { # AppImages
  icon_png
  fetch "https://github.com/AppImage/appimagetool/releases/download/$APPIMAGETOOL_VERSION/appimagetool-x86_64.AppImage" \
    appimagetool.AppImage "$APPIMAGETOOL_SHA256"
  chmod +x "$DL/appimagetool.AppImage"
  for arch in x86_64 aarch64; do
    local nodearch; nodearch=$([ "$arch" = x86_64 ] && echo x64 || echo arm64)
    local tarball="node-v$NODE_VERSION-linux-$nodearch.tar.xz"
    node_dist "$tarball"
    fetch "https://github.com/AppImage/type2-runtime/releases/download/$APPIMAGE_RUNTIME_VERSION/runtime-$arch" \
      "runtime-$arch" "$(runtime_sha256 "$arch")"
    local appdir="$OUT/KakurAI-$arch.AppDir"
    rm -rf "$appdir" && mkdir -p "$appdir/node"
    tar -xJf "$DL/$tarball" -C "$appdir/node" --strip-components 1
    cp -R "$PAYLOAD" "$appdir/app"
    cp "$OUT/kakurai.png" "$appdir/kakurai.png"
    cat > "$appdir/AppRun" <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
export KAKURAI_PROGRAM_DIR="$(dirname "${APPIMAGE:-$HERE}")"
exec "$HERE/node/bin/node" "$HERE/app/launcher.mjs" "$@"
EOF
    chmod +x "$appdir/AppRun"
    cat > "$appdir/kakurai.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=KakurAI
Comment=Isolated sandbox for AI coding agents, in the browser
Exec=AppRun
Icon=kakurai
Categories=Development;
Terminal=true
EOF
    ARCH=$arch "$DL/appimagetool.AppImage" --appimage-extract-and-run --runtime-file "$DL/runtime-$arch" \
      "$appdir" "$DIST/KakurAI-$arch.AppImage"
  done
}

macos() { # KakurAI.app, zipped
  icon_png
  png2icns "$OUT/kakurai.icns" "$OUT/kakurai.png" >/dev/null
  for arch in arm64 x64; do
    local tarball="node-v$NODE_VERSION-darwin-$arch.tar.xz"
    node_dist "$tarball"
    local app="$OUT/macos-$arch/KakurAI.app"
    rm -rf "$OUT/macos-$arch" && mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/node"
    tar -xJf "$DL/$tarball" -C "$app/Contents/Resources/node" --strip-components 1
    cp -R "$PAYLOAD" "$app/Contents/Resources/app"
    cp "$OUT/kakurai.icns" "$app/Contents/Resources/kakurai.icns"
    cat > "$app/Contents/MacOS/KakurAI" <<'EOF'
#!/bin/sh
RES="$(cd "$(dirname "$0")/../Resources" && pwd)"
export KAKURAI_PROGRAM_DIR="$(cd "$RES/../../.." && pwd)"
exec "$RES/node/bin/node" "$RES/app/launcher.mjs" "$@"
EOF
    chmod +x "$app/Contents/MacOS/KakurAI"
    cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>KakurAI</string>
  <key>CFBundleIdentifier</key><string>dev.krim.kakurai</string>
  <key>CFBundleExecutable</key><string>KakurAI</string>
  <key>CFBundleIconFile</key><string>kakurai</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.5</string>
</dict></plist>
EOF
    cp "$PAYLOAD/kakurai.default.env" "$OUT/macos-$arch/"
    (cd "$OUT/macos-$arch" && zip -qry "$DIST/KakurAI-macos-$arch.zip" KakurAI.app kakurai.default.env)
  done
}

windows() { # NSIS installer
  icon_png
  local zipname="node-v$NODE_VERSION-win-x64.zip"
  node_dist "$zipname"
  local stage="$OUT/windows"
  rm -rf "$stage" && mkdir -p "$stage"
  (cd "$stage" && unzip -q "$DL/$zipname" && mv "node-v$NODE_VERSION-win-x64" node)
  cp -R "$PAYLOAD" "$stage/app"
  cp "$PAYLOAD/kakurai.default.env" "$stage/"
  icotool -c -o "$stage/kakurai.ico" "$OUT/kakurai.png"
  makensis -V2 -DVERSION="$VERSION" -DSTAGE="$stage" -DOUTFILE="$DIST/KakurAI-Setup-x64.exe" \
    "$ROOT/app/installer.nsi"
}

case "${1:-all}" in
  payload) payload ;;
  linux) linux ;;
  macos) macos ;;
  windows) windows ;;
  all) payload; linux; macos; windows ;;
  *) echo "usage: $0 payload|linux|macos|windows|all" >&2; exit 1 ;;
esac

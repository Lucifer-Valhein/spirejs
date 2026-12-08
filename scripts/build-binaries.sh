#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPILER_DIR="$ROOT_DIR/packages/compiler-go"
OUT_DIR="$ROOT_DIR/dist-binaries"

mkdir -p "$OUT_DIR"
cd "$COMPILER_DIR"

TARGETS=(
  "linux/amd64"
  "linux/arm64"
  "darwin/amd64"
  "darwin/arm64"
  "windows/amd64"
)

for target in "${TARGETS[@]}"; do
  GOOS="${target%/*}"
  GOARCH="${target#*/}"
  EXT=""
  if [ "$GOOS" = "windows" ]; then
    EXT=".exe"
  fi
  OUT_NAME="aether-go-${GOOS}-${GOARCH}${EXT}"
  echo "Building $OUT_NAME..."
  CGO_ENABLED=0 GOOS="$GOOS" GOARCH="$GOARCH" go build -ldflags="-s -w" -o "$OUT_DIR/$OUT_NAME" .
done

ls -lh "$OUT_DIR"

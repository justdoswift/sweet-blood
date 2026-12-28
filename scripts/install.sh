#!/usr/bin/env bash
# Build and install sweet-blood runtime plus the launcher and JS harness.
set -euo pipefail
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
SRC="${PI_BLOOD_SRC:-$ROOT/pi-blood-src}"
BASE="${SWEET_BLOOD_HOME:-$HOME/.local/share/sweet-blood}"
export PATH="$HOME/.blood/bin:$PATH"
if [ ! -d "$SRC" ]; then
  echo "sweet-blood: source directory not found: $SRC" >&2
  exit 1
fi
(cd "$SRC" && BLOOD_TOOLCHAIN="${BLOOD_TOOLCHAIN:-0.0.23}" blood pkg fetch && BLOOD_TOOLCHAIN="${BLOOD_TOOLCHAIN:-0.0.23}" blood build pi.main -o "$SRC/pi-blood")
mkdir -p "$BASE/pi-blood" "$BASE/bin" "$BASE/harness/extensions" "$HOME/.local/bin"
cp "$SRC/pi-blood" "$BASE/pi-blood/pi-blood"
cp "$ROOT/bin/sweet-blood" "$BASE/bin/sweet-blood"
cp "$ROOT/bin/pi-blood-harness" "$BASE/bin/pi-blood-harness"
cp "$ROOT"/harness/extensions/*.js "$BASE/harness/extensions/"
chmod +x "$BASE/bin/sweet-blood" "$BASE/bin/pi-blood-harness" "$BASE/pi-blood/pi-blood"
ln -sf ../share/sweet-blood/bin/sweet-blood "$HOME/.local/bin/sweet-blood"
echo "installed sweet-blood -> $BASE/pi-blood/pi-blood (+ JS harness)"

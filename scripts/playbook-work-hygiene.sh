#!/usr/bin/env bash
# Move finished .playbook-work task dirs offline so agents do not re-ingest them.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$ROOT/.playbook-work"
ARCHIVE_ROOT="${NEXTRUSH_PLAYBOOK_ARCHIVE:-$HOME/.local/share/nextrush/playbook-work-archive}"
STAMP="$(date +%Y-%m-%d)"
ARCHIVE="$ARCHIVE_ROOT/$STAMP"
KEEP_NAME="${1:-}"

mkdir -p "$WORK" "$ARCHIVE"

if [[ -z "$KEEP_NAME" ]]; then
  if [[ -L "$WORK/CURRENT" ]]; then
    KEEP_NAME="$(basename "$(readlink -f "$WORK/CURRENT")")"
  else
    # Prefer a dir touched in the last 24h; else none (archive all).
    KEEP_NAME=""
    newest_mtime=0
    for d in "$WORK"/*/; do
      [[ -d "$d" ]] || continue
      name="$(basename "$d")"
      [[ "$name" == _* ]] && continue
      mtime=$(stat -c %Y "$d" 2>/dev/null || stat -f %m "$d")
      if (( mtime > newest_mtime )); then
        newest_mtime=$mtime
        KEEP_NAME="$name"
      fi
    done
  fi
fi

moved=0
shopt -s nullglob
for d in "$WORK"/*/; do
  # Skip symlinks (e.g. CURRENT -> active task).
  [[ -L "${d%/}" ]] && continue
  [[ -d "$d" ]] || continue
  name="$(basename "$d")"
  [[ "$name" == _* || "$name" == CURRENT ]] && continue
  if [[ -n "$KEEP_NAME" && "$name" == "$KEEP_NAME" ]]; then
    rm -rf "$d/ticks" 2>/dev/null || true
    find "$d" -type f \( -name '*.cpuprofile' -o -name 'Heap.*.md' -o -name '*.pb' \) -delete 2>/dev/null || true
    continue
  fi
  mv "$d" "$ARCHIVE/"
  moved=$((moved + 1))
done

for f in "$WORK"/*; do
  [[ -e "$f" ]] || continue
  [[ -L "$f" ]] && continue
  [[ -f "$f" ]] || continue
  base="$(basename "$f")"
  [[ "$base" == README.md ]] && continue
  mv "$f" "$ARCHIVE/"
  moved=$((moved + 1))
done

if [[ -n "$KEEP_NAME" && -d "$WORK/$KEEP_NAME" ]]; then
  ln -sfn "$KEEP_NAME" "$WORK/CURRENT"
fi

echo "playbook-work hygiene: kept=${KEEP_NAME:-<none>} archived_items=$moved archive=$ARCHIVE"
du -sh "$WORK" "$ARCHIVE" 2>/dev/null || true

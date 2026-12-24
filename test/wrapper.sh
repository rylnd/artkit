#!/usr/bin/env bash
# Checks scripts/artkit end to end on the host: capture into a fresh sketchbook
# repo, confirm the commit, then render the entry again and compare it with its
# preview. Needs docker and git.
#   test/wrapper.sh [image]
set -euo pipefail
image="${1:-${ARTKIT_IMAGE:-artkit}}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail() {
  echo "wrapper test failed: $*" >&2
  exit 1
}

mkdir -p "$tmp/project" "$tmp/book"
cp -R "$repo/test/fixtures/." "$tmp/project/"
git -C "$tmp/book" init -q
git -C "$tmp/book" config user.name "artkit test"
git -C "$tmp/book" config user.email "test@example.com"

cd "$tmp/project"
ARTKIT_IMAGE="$image" ARTKIT_SKETCHBOOK="$tmp/book" \
  "$repo/scripts/artkit" capture shared/main.js --seed 3 --title "Wrapper test" -q

[ "$(git -C "$tmp/book" rev-list --count HEAD)" = 1 ] || fail "expected exactly one commit"
[ -z "$(git -C "$tmp/book" status --porcelain)" ] || fail "the sketchbook has uncommitted changes"
entry="$(git -C "$tmp/book" ls-files | sed -n 's#/artkit\.json$##p')"
[ -n "$entry" ] || fail "no entry was committed"
for f in shared/main.js common/helpers.js preview.png README.md; do
  git -C "$tmp/book" ls-files --error-unmatch "$entry/$f" >/dev/null 2>&1 || fail "$entry/$f wasn't committed"
done

cd "$tmp/book"
ARTKIT_IMAGE="$image" "$repo/scripts/artkit" render "$entry/artkit.json" -o out/again.png -q
cmp -s out/again.png "$entry/preview.png" || fail "rendering the entry again doesn't match its preview"
[ -z "$(git status --porcelain)" ] || fail "rendering the entry again left files git doesn't ignore"
echo "wrapper: committed $entry, and it renders the same again"

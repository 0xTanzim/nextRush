#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

TIER="${1:-full}"
if [[ "$TIER" != "full" && "$TIER" != "fast" ]]; then
  echo "usage: prepush-gate.sh [full|fast]" >&2
  exit 2
fi

echo "== pre-push gate (${TIER}): verify (build/test/typecheck/lint/validate chain) =="
pnpm verify

echo "== pre-push gate (${TIER}): package exports =="
pnpm validate:package-exports

if [[ "$TIER" == "fast" ]]; then
  echo "PRE-PUSH GATE (fast) PASSED — request-cost and conformance skipped; run the full tier before merging."
  exit 0
fi

# Same stages as CI `request-cost-gate`. Cold/inproc ratios re-measure once and
# gate on the better sample when the first exceeds max (see lib/ratio-retry.mjs).
echo "== pre-push gate (${TIER}): request-cost (bun) =="
node apps/benchmark/suites/dev-check/check.mjs bundle cold inproc probe --rt bun

echo "== pre-push gate (${TIER}): request-cost (node) =="
node apps/benchmark/suites/dev-check/check.mjs bundle cold inproc probe --rt node

echo "== pre-push gate (${TIER}): request-cost (deno) + bookkeeping =="
if command -v deno >/dev/null 2>&1; then
  node apps/benchmark/suites/dev-check/check.mjs bundle cold inproc probe bookkeeping --rt deno
else
  echo "SKIP deno request-cost: deno not on PATH"
fi
node apps/benchmark/suites/dev-check/check.mjs bookkeeping

echo "== pre-push gate (${TIER}): runtime parity build =="
pnpm turbo run build --filter=@nextrush/adapter-conformance...

echo "== pre-push gate (${TIER}): conformance (bun) =="
if command -v bun >/dev/null 2>&1; then
  (cd packages/adapters/conformance/bun-runner && bun test)
else
  echo "SKIP bun conformance: bun not on PATH"
fi

echo "== pre-push gate (${TIER}): conformance (deno) =="
if command -v deno >/dev/null 2>&1; then
  (cd packages/adapters/conformance/deno-runner && deno task conformance)
else
  echo "SKIP deno conformance: deno not on PATH"
fi

echo "== pre-push gate (${TIER}): conformance (workerd) =="
(cd packages/adapters/conformance/workerd-runner && node --test conformance.workerd.test.mjs)

echo "PRE-PUSH GATE PASSED"

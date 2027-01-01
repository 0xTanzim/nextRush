#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

TIER="${1:-affected}"
if [[ "$TIER" != "affected" && "$TIER" != "full" && "$TIER" != "fast" ]]; then
  echo "usage: prepush-gate.sh [affected|fast|full]" >&2
  exit 2
fi

echo "== pre-push gate (${TIER}): frozen lockfile check =="
pnpm install --frozen-lockfile --lockfile-only --ignore-scripts

if [[ "$TIER" == "affected" ]]; then
  BASE_REF="${NEXTRUSH_BASE_REF:-origin/main}"
  if git rev-parse --verify "$BASE_REF" >/dev/null 2>&1; then
    echo "== pre-push gate (affected): turbo verify changed packages vs ${BASE_REF} =="
    pnpm exec turbo run verify --filter="...[$BASE_REF]" --filter="!website" --filter="!nextjs-app-16"
    if git diff --name-only "$BASE_REF"...HEAD | grep -qE '^(apps/website/|skills/|scripts/docs/|packages/errors/|packages/middleware/openapi/|packages/types/)'; then
      echo "== pre-push gate (affected): website typecheck + lint + registry parity =="
      pnpm --filter website typecheck
      pnpm --filter website lint
      pnpm --filter website docs:verify-registry
    fi
    if git diff --name-only "$BASE_REF"...HEAD | grep -qE '^(packages/adapters/nextjs/|packages/adapters/conformance/deploy-verification/nextjs-app-16/)'; then
      echo "== pre-push gate (affected): nextjs-app-16 build =="
      pnpm exec turbo run build --filter=nextjs-app-16...
    fi
  else
    echo "== pre-push gate (affected): no ${BASE_REF} ref — falling back to turbo verify =="
    pnpm exec turbo run verify --filter="!website" --filter="!nextjs-app-16"
  fi
  echo "== pre-push gate (affected): coverage threshold gate (enforced packages) =="
  bun scripts/check-coverage.ts
  echo "== pre-push gate (affected): parallel root validators =="
  bun scripts/run-validators.ts
  echo "PRE-PUSH GATE (affected) PASSED — full cross-runtime & request-cost suites run in PR CI (or NEXTRUSH_GATE_TIER=full)."
  exit 0
fi

if [[ "$TIER" == "full" ]]; then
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
fi

echo "== pre-push gate (${TIER}): verify (build/test/typecheck/lint/validate chain) =="
pnpm verify

echo "== pre-push gate (${TIER}): package exports =="
pnpm validate:package-exports

if [[ "$TIER" == "fast" ]]; then
  echo "PRE-PUSH GATE (fast) PASSED — request-cost and conformance skipped; run the full tier before merging."
  exit 0
fi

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

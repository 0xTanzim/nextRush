#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== pre-push gate: verify (build/test/typecheck/lint/validate chain) =="
pnpm verify

echo "== pre-push gate: package exports =="
pnpm validate:package-exports

echo "== pre-push gate: request-cost (bun) =="
node apps/benchmark/suites/dev-check/check.mjs bundle cold inproc probe --rt bun

echo "== pre-push gate: request-cost (node) =="
node apps/benchmark/suites/dev-check/check.mjs bundle cold inproc probe --rt node

echo "== pre-push gate: request-cost (deno) + bookkeeping =="
if command -v deno >/dev/null 2>&1; then
  node apps/benchmark/suites/dev-check/check.mjs bundle cold inproc probe bookkeeping --rt deno
else
  echo "SKIP deno request-cost: deno not on PATH"
fi
node apps/benchmark/suites/dev-check/check.mjs bookkeeping

echo "== pre-push gate: runtime parity build =="
pnpm turbo run build --filter=@nextrush/adapter-conformance...

echo "== pre-push gate: conformance (bun) =="
if command -v bun >/dev/null 2>&1; then
  (cd packages/adapters/conformance/bun-runner && bun test)
else
  echo "SKIP bun conformance: bun not on PATH"
fi

echo "== pre-push gate: conformance (deno) =="
if command -v deno >/dev/null 2>&1; then
  (cd packages/adapters/conformance/deno-runner && deno task conformance)
else
  echo "SKIP deno conformance: deno not on PATH"
fi

echo "== pre-push gate: conformance (workerd) =="
(cd packages/adapters/conformance/workerd-runner && node --test conformance.workerd.test.mjs)

echo "PRE-PUSH GATE PASSED"

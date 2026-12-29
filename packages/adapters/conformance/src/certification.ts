import { capabilitiesFor } from '@nextrush/runtime/core';
import type { Runtime } from '@nextrush/types';
import { drivers } from './drivers';

export const FEATURES = [
  'Request',
  'Streaming',
  'AbortSignal',
  'Cookies',
  'Multipart',
  'SSE',
  'Compression',
  'WebSockets',
  'Shutdown',
  'Timeouts',
] as const;
export type Feature = (typeof FEATURES)[number];

export type Support = 'full' | 'partial' | 'capability-only' | 'na' | 'none';

// Only features backed by executed assertions; Multipart/Compression are pass-through only and WebSockets has no adapter.
const TESTED_FEATURES: ReadonlySet<Feature> = new Set([
  'Request',
  'Cookies',
  'Streaming',
  'SSE',
  'AbortSignal',
  'Shutdown',
  'Timeouts',
]);

export type ProofLevel = 'real-runtime' | 'simulated';

export type RealRuntimeCoverage = 'full-suite' | 'curated-subset' | 'n/a';

const REAL_RUNTIME_COVERAGE: Record<string, RealRuntimeCoverage> = {
  node: 'full-suite',
  bun: 'full-suite',
  deno: 'full-suite',
  edge: 'curated-subset', // workerd isolate cannot receive per-test closures over HTTP
  serverless: 'n/a',
  nextjs: 'n/a',
};

const REAL_RUNTIME_RUNNER_EXISTS: Record<string, boolean> = {
  node: true,
  bun: true,
  deno: true,
  edge: true,
  serverless: false,
  nextjs: false,
};

export interface CertInput {
  readonly name: string;
  readonly capabilities: ReturnType<typeof capabilitiesFor>;
  readonly handlerTimeout504: boolean;
  readonly teardownOnShutdown: boolean;
  readonly transportAbortFiresSignal: boolean;
  readonly proofLevel: ProofLevel;
  readonly realRuntimeCoverage: RealRuntimeCoverage;
}

const RUNTIME_OF: Record<string, Runtime> = {
  node: 'node',
  bun: 'bun',
  deno: 'deno',
  edge: 'cloudflare-workers',
  serverless: 'node',
  nextjs: 'node',
};

export function featureSupport(feature: Feature, input: CertInput): Support {
  const c = input.capabilities;
  const raw = rawFeatureSupport(feature, input, c);
  // Cap unexecuted features at capability-only; preserve na because it marks scope, not support.
  if (raw === 'na') return 'na';
  if (!TESTED_FEATURES.has(feature) && (raw === 'full' || raw === 'partial')) {
    return 'capability-only';
  }
  return raw;
}

function rawFeatureSupport(
  feature: Feature,
  input: CertInput,
  c: CertInput['capabilities']
): Support {
  switch (feature) {
    case 'Request':
    case 'Cookies':
      return 'full';
    case 'Streaming':
    case 'SSE':
    case 'Multipart':
      return c.webStreams ? 'full' : 'none';
    case 'Compression':
      return c.webStreams || c.nodeStreams ? 'full' : 'none';
    case 'WebSockets':
      return c.webSocket ? 'full' : 'none';
    case 'AbortSignal':
      // Buffered serverless events cannot abort mid-request; timeout-only signal counts as partial.
      return input.transportAbortFiresSignal ? 'full' : 'partial';
    case 'Shutdown':
      // Edge/serverless have no server lifetime, so shutdown is n/a rather than a failure.
      return input.teardownOnShutdown ? 'full' : 'na';
    case 'Timeouts':
      return input.handlerTimeout504 ? 'full' : 'partial';
  }
}

const WEIGHT: Record<Support, number> = { full: 1, partial: 0.5, 'capability-only': 0, none: 0, na: 0 };

export function coverageOf(input: CertInput): number {
  let score = 0;
  let applicable = 0;
  for (const feature of FEATURES) {
    const support = featureSupport(feature, input);
    if (support === 'na') continue;
    applicable += 1;
    score += WEIGHT[support];
  }
  return Math.round((score / applicable) * 1000) / 10;
}

export function certInputs(): CertInput[] {
  return drivers.map((d) => ({
    name: d.name,
    capabilities: capabilitiesFor(RUNTIME_OF[d.name] ?? 'unknown'),
    handlerTimeout504: d.handlerTimeout504,
    teardownOnShutdown: d.teardownOnShutdown,
    transportAbortFiresSignal: d.transportAbortFiresSignal,
    proofLevel: REAL_RUNTIME_RUNNER_EXISTS[d.name] === true ? 'real-runtime' : 'simulated',
    realRuntimeCoverage: REAL_RUNTIME_COVERAGE[d.name] ?? 'n/a',
  }));
}

const CELL: Record<Support, string> = {
  full: '✅',
  partial: '⚠️',
  'capability-only': '🔷',
  na: '➖',
  none: '❌',
};
const PROOF_LABEL: Record<ProofLevel, string> = {
  'real-runtime': '🟢 real-runtime',
  simulated: '🟡 simulated',
};

const COVERAGE_BREADTH_LABEL: Record<RealRuntimeCoverage, string> = {
  'full-suite': '🟢 full-suite',
  'curated-subset': '🟠 curated-subset',
  'n/a': '➖ n/a',
};

export function renderCertificationMarkdown(): string {
  const inputs = certInputs();
  const header = `| Feature | ${inputs.map((i) => i.name).join(' | ')} |`;
  const sep = `| --- | ${inputs.map(() => '---').join(' | ')} |`;
  // Must follow the GFM separator row or Markdown tables render broken.
  const proofRow = `| **Proof** | ${inputs.map((i) => `**${PROOF_LABEL[i.proofLevel]}**`).join(' | ')} |`;
  const coverageBreadthRow = `| **Real-runtime breadth** | ${inputs.map((i) => `**${COVERAGE_BREADTH_LABEL[i.realRuntimeCoverage]}**`).join(' | ')} |`;
  const rows = FEATURES.map((feature) => {
    const cells = inputs.map((i) => CELL[featureSupport(feature, i)]);
    return `| ${feature} | ${cells.join(' | ')} |`;
  });
  const coverage = `| **Coverage** | ${inputs.map((i) => `**${String(coverageOf(i))}%**`).join(' | ')} |`;

  return [
    '# NextRush Runtime Certification Matrix',
    '',
    '> **Generated — do not edit by hand.** Regenerate with',
    '> `pnpm --filter @nextrush/adapter-conformance cert:matrix`.',
    '> Derived from the capability profiles (`capabilitiesFor()`) and the',
    '> cross-adapter conformance driver flags — the same data the conformance',
    '> suite asserts. A capability regression drops the affected runtime here.',
    '',
    '> **Proof level.** The `Proof` row states whether that column\'s result comes',
    '> from execution on the REAL runtime (a separate real-runtime runner:',
    '> `bun-runner/`, `deno-runner/`, `workerd-runner/`, or the native Node driver)',
    '> or from the in-process driver SIMULATION (`drivers/web-driver.ts`, which',
    '> always runs under Node/vitest regardless of which target it simulates).',
    '> Only 🟢 `real-runtime` rows back a "proven" claim in public docs — see',
    '> `docs/audits/08-runtime-compatibility-gap-analysis.md`.',
    '',
    '> **Real-runtime breadth (F-01, ADR-0010).** Even among `real-runtime` columns,',
    '> HOW MUCH of the shared behavioral contract each real runner actually proves',
    '> differs: `full-suite` means it runs the identical `defineConformanceSuite`',
    '> the in-process driver runs (Bun/Deno run their real binary IN-PROCESS with',
    '> the test, so the suite\'s per-case closures work normally — a behavior added',
    '> to the suite automatically runs there too). `curated-subset` means only a',
    '> hand-picked assertion set could be proven — workerd is a genuinely SEPARATE',
    '> isolate reached only over HTTP via miniflare, so the suite\'s closures cannot',
    '> cross that boundary; widening it needs a data-driven driver contract, an',
    '> RFC-gated decision this change does not make unilaterally.',
    '',
    'Legend: ✅ full (executed assertion) · ⚠️ partial (different model) · 🔷 capability-only (no executed assertion, F-02) · ➖ not applicable by design · ❌ unsupported',
    '',
    header,
    sep,
    proofRow,
    coverageBreadthRow,
    ...rows,
    coverage,
    '',
    '## Notes',
    '',
    '- **Timeouts** — ✅ full on every runtime (F-04/ADR-0010): Node now races the',
    '  handler against `timeout` and returns a clean 504, cancelling via `ctx.signal`,',
    '  the same contract Bun/Deno/Edge/serverless already used. `server.timeout`',
    '  remains an independent socket-level slow-client guard on Node, unaffected.',
    '- **Multipart / Compression / WebSockets** — 🔷 capability-only (F-02): support',
    '  is inferred from a `capabilitiesFor()` bit, not an executed cross-adapter',
    "  conformance assertion — the adapters implement no multipart parser, no",
    '  response-compression, and no WebSocket-upgrade path today. Not counted as',
    '  `full`/proven; add a real conformance assertion to graduate a feature out of',
    '  this state (as Streaming/SSE did — see `#20` in `suite.ts`).',
    '- **AbortSignal** — ⚠️ for `serverless`: the platform delivers a buffered event,',
    '  so there is no mid-request transport abort; `ctx.signal` still fires on timeout.',
    '- **Shutdown** — ➖ for `edge`/`serverless`: no server lifetime, so extension',
    "  `destroy()` never runs (F-14). Excluded from coverage rather than scored as a failure.",
    '- **Proof (`serverless`)** — 🟡 simulated here because its real deployment runtime',
    '  IS Node (Lambda/GCF/Azure all run Node); real-runtime coverage for that target',
    "  is `node`'s own row, not double-counted as a second real-runtime proof.",
    '- **Proof (`nextjs`)** — 🟡 simulated here: this column runs the in-process',
    '  App Router driver. Separately, `deploy-verification/nextjs-app-16` proves the',
    '  adapter over a real `next build` + `next start` server with JSON CRUD, dynamic',
    '  params, 404/405, OPTIONS/HEAD, and body-parser errors',
    '  (`pnpm --filter nextjs-app-16 test:integration`). That is a curated subset, not',
    '  the shared conformance suite, so it is reported here and in the',
    '  deploy-verification README rather than counted as real-runtime breadth; a',
    '  passing build alone is never integration proof.',
    '',
  ].join('\n');
}

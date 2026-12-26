'use client';

import { Check, Cpu, X } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { HighlightedBlock } from './syntax-tokens';
import { PredictChallenge, type PredictChallengeConfig, useConceptMastery } from './visual-stage';

type RuntimeKey = 'bun' | 'node' | 'edge' | 'lambda' | 'deno';

interface RuntimeSocket {
  readonly id: RuntimeKey;
  readonly rank: string;
  readonly label: string;
  readonly adapter: string;
  readonly ingress: string;
  readonly entryCode: string;
  readonly note: string;
  readonly capabilities: ReadonlyArray<{ readonly label: string; readonly ok: boolean }>;
}

const RUNTIME_SOCKETS: readonly RuntimeSocket[] = [
  {
    id: 'bun',
    rank: '#1 Primary',
    label: 'Bun',
    adapter: 'Native Bun.serve',
    ingress: 'Native Web Request → app.fetch(req)',
    entryCode: `import { app } from './app';\n\nexport default {\n  port: 8080,\n  fetch: app.fetch,\n};`,
    note: 'Fastest local dev loop with zero adapter translation — Bun already speaks Web Request/Response natively.',
    capabilities: [
      { label: 'Web Streams & SSE', ok: true },
      { label: 'Disk Uploads', ok: true },
      { label: 'Zero Adapter Overhead', ok: true },
    ],
  },
  {
    id: 'node',
    rank: '#2',
    label: 'Node.js',
    adapter: '@nextrush/adapter-node',
    ingress: 'http.IncomingMessage → Request → app.fetch',
    entryCode: `import { serve } from 'nextrush';\nimport { app } from './app';\n\nawait serve(app, { port: 8080 });`,
    note: 'Requires Node >= 24.0.0. Bundled directly inside the main nextrush package with graceful SIGTERM draining.',
    capabilities: [
      { label: 'Web Streams & SSE', ok: true },
      { label: 'Disk Uploads', ok: true },
      { label: 'Graceful Shutdown', ok: true },
    ],
  },
  {
    id: 'edge',
    rank: '#3',
    label: 'Edge Workers',
    adapter: '@nextrush/adapter-edge',
    ingress: 'FetchEvent / Worker fetch → app.fetch',
    entryCode: `import { app } from './app';\n\nexport default {\n  fetch: app.fetch,\n};`,
    note: 'Core packages contain zero node:* imports (CI-enforced). Use memory/R2 storage instead of local filesystem disk writes.',
    capabilities: [
      { label: 'Web Streams & SSE', ok: true },
      { label: 'Disk Uploads', ok: false },
      { label: 'Zero Cold Start', ok: true },
    ],
  },
  {
    id: 'lambda',
    rank: '#4',
    label: 'AWS Lambda',
    adapter: '@nextrush/adapter-serverless',
    ingress: 'API Gateway v2 Event → Request → app.fetch',
    entryCode: `import { createLambdaHandler } from '@nextrush/adapter-serverless';\nimport { app } from './app';\n\nexport const handler = createLambdaHandler(app);`,
    note: 'Maps API Gateway / Function URL events into standard Request objects without rewriting any route or middleware.',
    capabilities: [
      { label: 'Web Streams & SSE', ok: true },
      { label: 'Event Auto-Mapping', ok: true },
      { label: 'Persistent Local Disk', ok: false },
    ],
  },
  {
    id: 'deno',
    rank: '#5 Last',
    label: 'Deno',
    adapter: 'Native Deno.serve',
    ingress: 'Native Web Request → app.fetch(req)',
    entryCode: `import { app } from './app.ts';\n\nDeno.serve({ port: 8080 }, app.fetch);`,
    note: 'Listed last by framework runtime priority. Works out of the box because core APIs use standard Web primitives.',
    capabilities: [
      { label: 'Web Streams & SSE', ok: true },
      { label: 'Disk Uploads', ok: true },
      { label: 'Zero Adapter Overhead', ok: true },
    ],
  },
] as const;

export function RuntimeAdapterVisualizer() {
  const mastery = useConceptMastery();
  const solved = mastery.mastered.includes('runtime');
  const onSolved = useCallback(() => mastery.unlock('runtime'), [mastery]);

  const [activeId, setActiveId] = useState<RuntimeKey>('bun');
  const socket = RUNTIME_SOCKETS.find((r) => r.id === activeId) ?? RUNTIME_SOCKETS[0];

  const predictConfig: PredictChallengeConfig = useMemo(
    () => ({
      prompt: 'You write your API locally on Bun and later deploy it to Cloudflare Edge Workers. How many route handlers must you rewrite?',
      options: [
        {
          id: 'zero',
          label: 'Zero — only swap the 3-line entrypoint; app.fetch stays identical',
          feedback:
            'Core, router, and portable middleware contain zero node:* imports. Only runtime-specific features like local disk storage change.',
        },
        {
          id: 'all',
          label: 'All of them — Edge Workers use a completely different router API',
          feedback:
            'NextRush separates core business logic from runtime adapters so your routes stay 100% portable.',
        },
      ],
      correctId: 'zero',
      onRevealProof: () => setActiveId('edge'),
    }),
    [],
  );

  return (
    <div className="not-prose my-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-3.5 py-2.5">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          <span className="mr-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--ds-link)]">
            Mental Model
          </span>
          Think of <code className="ds-api">app.fetch</code> like a universal USB-C plug — click any runtime socket below to see how the exact same app boots there.
        </p>
        <span className="shrink-0 rounded-full border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-bun-text)]">
          Bun #1 → Node → Edge → Lambda → Deno
        </span>
      </div>

      <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">Choose target runtime socket</legend>
        {RUNTIME_SOCKETS.map((rt) => {
          const active = rt.id === activeId;
          return (
            <button
              key={rt.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setActiveId(rt.id);
                onSolved();
              }}
              className="ds-focus inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 font-mono text-xs font-semibold transition-all"
              style={{
                borderColor: active
                  ? rt.id === 'bun'
                    ? 'var(--ds-bun)'
                    : 'var(--ds-fn)'
                  : 'var(--ds-line)',
                backgroundColor: active
                  ? rt.id === 'bun'
                    ? 'var(--ds-bun-wash)'
                    : 'var(--ds-fn-wash)'
                  : 'var(--ds-card)',
                color: active
                  ? rt.id === 'bun'
                    ? 'var(--ds-bun-text)'
                    : 'var(--ds-fn-text)'
                  : 'var(--ds-fg-secondary)',
              }}
            >
              <Cpu className="size-3.5" aria-hidden="true" />
              <span>{rt.label}</span>
              <span className="rounded bg-[var(--ds-page)] px-1.5 py-0.5 text-[10px] text-[var(--ds-fg-muted)]">
                {rt.rank}
              </span>
            </button>
          );
        })}
      </fieldset>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div
          aria-live="polite"
          className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-page)] p-4"
        >
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold text-[var(--ds-fg)]">
                {socket.label} · {socket.adapter}
              </span>
              <span className="rounded bg-[var(--ds-bun-wash)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ds-bun-text)]">
                {socket.rank}
              </span>
            </div>
            <div className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] px-3 py-2 font-mono text-[11px] text-[var(--ds-fg)]">
              {socket.ingress}
            </div>
            <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">{socket.note}</p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {socket.capabilities.map((cap) => (
              <span
                key={cap.label}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] font-medium"
                style={{
                  borderColor: cap.ok ? 'var(--ds-ok-border)' : 'var(--ds-err-border)',
                  backgroundColor: cap.ok ? 'var(--ds-ok-wash)' : 'var(--ds-err-wash)',
                  color: cap.ok ? 'var(--ds-ok-text)' : 'var(--ds-err-text)',
                }}
              >
                {cap.ok ? (
                  <Check className="size-3" aria-hidden="true" />
                ) : (
                  <X className="size-3" aria-hidden="true" />
                )}
                {cap.label}
              </span>
            ))}
          </div>
        </div>

        <div
          className="min-w-0 overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
          style={{ boxShadow: 'var(--ds-inner-well)' }}
        >
          <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
            <span>{socket.label} Entrypoint</span>
            <span>app.ts stays 100% unchanged</span>
          </div>
          <pre className="ds-thin-scroll overflow-x-auto p-4 font-mono text-xs leading-7">
            <code>
              <HighlightedBlock code={socket.entryCode} />
            </code>
          </pre>
        </div>
      </div>

      <PredictChallenge config={predictConfig} solved={solved} onSolved={onSolved} />
    </div>
  );
}

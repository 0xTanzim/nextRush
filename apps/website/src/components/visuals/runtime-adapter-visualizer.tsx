'use client';

import { Check, Cpu, X } from 'lucide-react';
import { useState } from 'react';
import { HighlightedBlock } from './syntax-tokens';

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
    ingress: 'Web Request -> toFetchHandler(app)(req)',
    entryCode: `import { toFetchHandler } from 'nextrush/fetch';\nimport { app } from './app';\n\nexport default {\n  port: 8080,\n  fetch: toFetchHandler(app),\n};`,
    note: 'Primary local and production runtime. Bun handles Web Request and Response natively with zero adapter translation.',
    capabilities: [
      { label: 'Web Streams and SSE', ok: true },
      { label: 'Disk uploads', ok: true },
      { label: 'Zero adapter overhead', ok: true },
    ],
  },
  {
    id: 'node',
    rank: '#2',
    label: 'Node.js',
    adapter: '@nextrush/adapter-node',
    ingress: 'IncomingMessage -> Request -> toFetchHandler(app)',
    entryCode: `import { serve } from 'nextrush/serve';\nimport { app } from './app';\n\nawait serve(app, { port: 8080 });`,
    note: 'Requires Node >= 24.0.0. Re-exported from nextrush/serve (and nextrush/node) with graceful SIGTERM shutdown.',
    capabilities: [
      { label: 'Web Streams and SSE', ok: true },
      { label: 'Disk uploads', ok: true },
      { label: 'Graceful shutdown', ok: true },
    ],
  },
  {
    id: 'edge',
    rank: '#3',
    label: 'Edge Workers',
    adapter: '@nextrush/adapter-edge',
    ingress: 'Worker fetch -> toFetchHandler(app)',
    entryCode: `import { toFetchHandler } from 'nextrush/fetch';\nimport { app } from './app';\n\nexport default {\n  fetch: toFetchHandler(app),\n};`,
    note: 'Core packages contain zero node:* imports (CI enforced). Use memory or object storage instead of local filesystem writes.',
    capabilities: [
      { label: 'Web Streams and SSE', ok: true },
      { label: 'Disk uploads', ok: false },
      { label: 'Zero cold start', ok: true },
    ],
  },
  {
    id: 'lambda',
    rank: '#4',
    label: 'AWS Lambda',
    adapter: '@nextrush/adapter-serverless',
    ingress: 'API Gateway v2 Event -> Request -> toFetchHandler(app)',
    entryCode: `import { createLambdaHandler } from '@nextrush/adapter-serverless';\nimport { app } from './app';\n\nexport const handler = createLambdaHandler(app);`,
    note: 'Maps API Gateway and Function URL events into Web Request objects without modifying route handlers.',
    capabilities: [
      { label: 'Web Streams and SSE', ok: true },
      { label: 'Event auto-mapping', ok: true },
      { label: 'Persistent local disk', ok: false },
    ],
  },
  {
    id: 'deno',
    rank: '#5 Last',
    label: 'Deno',
    adapter: 'Native Deno.serve',
    ingress: 'Web Request -> toFetchHandler(app)(req)',
    entryCode: `import { toFetchHandler } from 'nextrush/fetch';\nimport { app } from './app.ts';\n\nDeno.serve({ port: 8080 }, toFetchHandler(app));`,
    note: 'Listed last by runtime priority. Runs toFetchHandler(app) directly on Web Standards.',
    capabilities: [
      { label: 'Web Streams and SSE', ok: true },
      { label: 'Disk uploads', ok: true },
      { label: 'Zero adapter overhead', ok: true },
    ],
  },
] as const;

export function RuntimeAdapterVisualizer() {
  const [activeId, setActiveId] = useState<RuntimeKey>('bun');
  const socket = RUNTIME_SOCKETS.find((r) => r.id === activeId) ?? RUNTIME_SOCKETS[0];

  return (
    <div className="not-prose my-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          Every runtime adapter forwards standard Web Request objects to <code className="ds-api">toFetchHandler(app)</code> without changing route handlers.
        </p>
        <span className="shrink-0 rounded-full border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-bun-text)]">
          Bun, Node 24+, Edge, Lambda, Deno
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
              onClick={() => setActiveId(rt.id)}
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
          className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4"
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
            <span>{socket.label} entrypoint</span>
            <span>app.ts stays unchanged</span>
          </div>
          <pre className="ds-thin-scroll overflow-x-auto p-4 font-mono text-xs leading-7">
            <code>
              <HighlightedBlock code={socket.entryCode} />
            </code>
          </pre>
        </div>
      </div>
    </div>
  );
}

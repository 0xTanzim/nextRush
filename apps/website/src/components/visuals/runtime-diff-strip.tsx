'use client';

import { useState } from 'react';
import { HighlightedLine } from './syntax-tokens';

type RuntimeKey = 'bun' | 'node' | 'edge' | 'lambda' | 'deno';

interface RuntimeSpec {
  readonly id: RuntimeKey;
  readonly label: string;
  readonly priority: string;
  readonly adapterImport: string;
  readonly bootLine: string;
  readonly filesystem: string;
  readonly sse: string;
  readonly subpath: string;
}

const RUNTIMES: readonly RuntimeSpec[] = [
  {
    id: 'bun',
    label: 'Bun',
    priority: 'Primary',
    adapterImport: "import { serve } from '@nextrush/adapter-bun';",
    bootLine: 'await serve(app, { port: 3000 });',
    filesystem: 'Native Bun.file() + node:fs',
    sse: 'Native ReadableStream',
    subpath: '@nextrush/adapter-bun',
  },
  {
    id: 'node',
    label: 'Node >= 24',
    priority: 'Priority 2',
    adapterImport: "import { serve } from 'nextrush/serve';",
    bootLine: 'await serve(app, { port: 3000 });',
    filesystem: 'node:fs/promises + DiskStorage',
    sse: 'Web Stream over http.Server',
    subpath: 'nextrush/serve / @nextrush/adapter-node',
  },
  {
    id: 'edge',
    label: 'Edge',
    priority: 'Priority 3',
    adapterImport: "import { createCloudflareHandler } from '@nextrush/adapter-edge';",
    bootLine: 'export default createCloudflareHandler(app);',
    filesystem: 'Memory / KV / R2 only',
    sse: 'Web ReadableStream',
    subpath: '@nextrush/adapter-edge',
  },
  {
    id: 'lambda',
    label: 'Lambda',
    priority: 'Priority 4',
    adapterImport: "import { createLambdaHandler } from '@nextrush/adapter-serverless';",
    bootLine: 'export const handler = createLambdaHandler(app);',
    filesystem: 'Ephemeral /tmp only',
    sse: 'Response streaming URL',
    subpath: '@nextrush/adapter-serverless',
  },
  {
    id: 'deno',
    label: 'Deno',
    priority: 'Priority 5',
    adapterImport: "import { toFetchHandler } from 'nextrush/fetch';",
    bootLine: 'Deno.serve({ port: 3000 }, toFetchHandler(app));',
    filesystem: 'Explicit --allow-read/--allow-write',
    sse: 'Web ReadableStream',
    subpath: 'nextrush',
  },
];

export function RuntimeDiffStrip() {
  const [selected, setSelected] = useState<RuntimeKey>('bun');
  const active = RUNTIMES.find((rt) => rt.id === selected) ?? RUNTIMES[0];

  return (
    <div className="not-prose overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
        <span className="text-xs font-semibold text-[var(--ds-fg)]">
          Runtime boot delta (Bun first, zero handler changes)
        </span>
        <span className="font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
          {active.priority}
        </span>
      </div>

      <div className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-4 py-2.5">
        <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
          <legend className="sr-only">Target runtime</legend>
          {RUNTIMES.map((rt) => {
            const isSelected = rt.id === active.id;
            return (
              <button
                key={rt.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelected(rt.id)}
                className="ds-focus min-h-8 cursor-pointer rounded-lg border px-3 font-mono text-xs font-semibold transition-colors"
                style={{
                  borderColor: isSelected ? 'var(--ds-brand-solid)' : 'var(--ds-line)',
                  backgroundColor: isSelected ? 'var(--ds-fn-wash)' : 'var(--ds-card)',
                  color: isSelected ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                }}
              >
                {rt.label}
              </button>
            );
          })}
        </fieldset>
      </div>

      <div className="ds-thin-scroll overflow-x-auto border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code)] py-2.5 font-mono text-xs leading-6">
        <div className="flex min-w-max items-center gap-3 px-4">
          <span className="w-3 shrink-0 select-none text-right text-[var(--ds-fg-subtle)]">1</span>
          <code className="whitespace-pre">
            <HighlightedLine text={active.adapterImport} />
          </code>
        </div>
        <div className="flex min-w-max items-center gap-3 px-4 text-[var(--ds-fg-muted)]">
          <span className="w-3 shrink-0 select-none text-right text-[var(--ds-fg-subtle)]">2</span>
          <code className="whitespace-pre">
            <HighlightedLine text="const app = createApp().get('/health', (ctx) => ctx.json({ ok: true }));" />
          </code>
        </div>
        <div className="ds-code-line-active flex min-w-max items-center gap-3 px-4">
          <span className="w-3 shrink-0 select-none text-right font-semibold text-[var(--ds-fn-text)]">3</span>
          <code className="whitespace-pre">
            <HighlightedLine text={active.bootLine} />
          </code>
        </div>
      </div>

      <dl className="m-0 grid divide-y divide-[var(--ds-line-subtle)] bg-[var(--ds-card)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-2.5">
          <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            Filesystem
          </dt>
          <dd className="mt-0.5 text-xs font-medium text-[var(--ds-fg)]">{active.filesystem}</dd>
        </div>
        <div className="px-4 py-2.5">
          <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            Streaming SSE
          </dt>
          <dd className="mt-0.5 text-xs font-medium text-[var(--ds-fg)]">{active.sse}</dd>
        </div>
        <div className="px-4 py-2.5">
          <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            Entrypoint package
          </dt>
          <dd className="mt-0.5 font-mono text-xs font-semibold text-[var(--ds-fn-text)]">
            {active.subpath}
          </dd>
        </div>
      </dl>
    </div>
  );
}

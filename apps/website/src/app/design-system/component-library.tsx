'use client';

import {
  AlertCircle,
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  Info,
  Lightbulb,
  Minus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useState } from 'react';
import {
  type ApiMemberRow,
  ApiTable,
  DiagramFrame,
  HighlightedBlock,
  InstallPill,
  type PipelineStepItem,
  PipelineStepper,
  RuntimeDiffStrip,
} from '@/components/visuals';

interface RuntimeChipInfo {
  readonly id: 'bun' | 'node' | 'edge' | 'lambda' | 'deno';
  readonly rank: string;
  readonly monogram: string;
  readonly label: string;
  readonly toneVar: string;
  readonly textVar: string;
  readonly washVar: string;
  readonly borderVar: string;
  readonly adapter: string;
  readonly caveat: string;
}

const RUNTIME_CHIPS: readonly RuntimeChipInfo[] = [
  {
    id: 'bun',
    rank: '#1',
    monogram: 'Bn',
    label: 'Bun',
    toneVar: 'var(--ds-bun)',
    textVar: 'var(--ds-bun-text)',
    washVar: 'var(--ds-bun-wash)',
    borderVar: 'var(--ds-bun-border)',
    adapter: 'Native Bun.serve',
    caveat: 'Primary runtime: fastest dev loop and zero adapter overhead.',
  },
  {
    id: 'node',
    rank: '#2',
    monogram: 'Nd',
    label: 'Node.js',
    toneVar: 'var(--ds-ok)',
    textVar: 'var(--ds-ok-text)',
    washVar: 'var(--ds-ok-wash)',
    borderVar: 'var(--ds-ok-border)',
    adapter: '@nextrush/adapter-node',
    caveat: 'Requires Node >= 24.0.0. Bundled directly inside nextrush.',
  },
  {
    id: 'edge',
    rank: '#3',
    monogram: 'Eg',
    label: 'Edge',
    toneVar: 'var(--ds-info)',
    textVar: 'var(--ds-info-text)',
    washVar: 'var(--ds-info-wash)',
    borderVar: 'var(--ds-info-border)',
    adapter: '@nextrush/adapter-edge',
    caveat: 'Zero node:* imports in L1 core. Disk uploads require Node or Bun.',
  },
  {
    id: 'lambda',
    rank: '#4',
    monogram: 'Lm',
    label: 'Lambda',
    toneVar: 'var(--ds-warn)',
    textVar: 'var(--ds-warn-text)',
    washVar: 'var(--ds-warn-wash)',
    borderVar: 'var(--ds-warn-border)',
    adapter: '@nextrush/adapter-serverless',
    caveat: 'Wraps API Gateway events into standard Web Request and Response objects.',
  },
  {
    id: 'deno',
    rank: '#5',
    monogram: 'Dn',
    label: 'Deno',
    toneVar: 'var(--ds-fg-muted)',
    textVar: 'var(--ds-fg-secondary)',
    washVar: 'var(--ds-elevated)',
    borderVar: 'var(--ds-line-strong)',
    adapter: 'Deno.serve',
    caveat: 'Listed last by runtime priority. Uses pure Web Standards fetch.',
  },
] as const;

interface TypeRole {
  readonly id: string;
  readonly role: string;
  readonly token: string;
  readonly meta: string;
  readonly sample: string;
  readonly className: string;
  readonly style: Record<string, string | number>;
}

const TYPE_ROLES: readonly TypeRole[] = [
  {
    id: 'display',
    role: 'Display',
    token: '--ds-text-display',
    meta: 'clamp(2.35rem,5vw,3.75rem) / 1.05',
    sample: 'Explicit contracts across runtimes.',
    className: 'font-semibold text-[var(--ds-fg)]',
    style: {
      fontSize: 'var(--ds-text-display)',
      lineHeight: 'var(--ds-lead-tight)',
      letterSpacing: 'var(--ds-track-display)',
    },
  },
  {
    id: 'h1',
    role: 'H1',
    token: '--ds-text-h1',
    meta: 'clamp(1.95rem,3.4vw,2.65rem) / 1.18',
    sample: 'Getting started with Bun',
    className: 'font-semibold text-[var(--ds-fg)]',
    style: {
      fontSize: 'var(--ds-text-h1)',
      lineHeight: 'var(--ds-lead-heading)',
      letterSpacing: 'var(--ds-track-heading)',
    },
  },
  {
    id: 'h2',
    role: 'H2',
    token: '--ds-text-h2',
    meta: 'clamp(1.45rem,2.4vw,1.9rem) / 1.18',
    sample: 'Routing and parameter constraints',
    className: 'font-semibold text-[var(--ds-fg)]',
    style: {
      fontSize: 'var(--ds-text-h2)',
      lineHeight: 'var(--ds-lead-heading)',
      letterSpacing: 'var(--ds-track-heading)',
    },
  },
  {
    id: 'h3',
    role: 'H3',
    token: '--ds-text-h3',
    meta: '1.1875rem (19px) / 1.3',
    sample: 'Pure Functional middleware',
    className: 'font-semibold text-[var(--ds-fg)]',
    style: { fontSize: 'var(--ds-text-h3)', lineHeight: 1.3 },
  },
  {
    id: 'lead',
    role: 'Lead',
    token: '--ds-text-lead',
    meta: '1.09375rem (17.5px) / 58ch',
    sample: 'One Web-Standard core across Bun, Node, Edge, Lambda, and Deno.',
    className: 'max-w-[58ch] text-[var(--ds-fg-secondary)]',
    style: { fontSize: 'var(--ds-text-lead)', lineHeight: 1.6 },
  },
  {
    id: 'body',
    role: 'Body',
    token: '--ds-text-body',
    meta: '0.9375rem (15px) / 1.68 / 64ch',
    sample: 'Handlers receive explicit Request context and return standard Response values with predictable error envelopes.',
    className: 'max-w-[64ch] text-[var(--ds-fg-secondary)]',
    style: { fontSize: 'var(--ds-text-body)', lineHeight: 'var(--ds-lead-body)' },
  },
  {
    id: 'small',
    role: 'Small',
    token: '--ds-text-sm',
    meta: '0.8125rem (13px) / 1.55',
    sample: 'Verified against packages/nextrush@4.4.0 on Bun and Node >= 24.',
    className: 'text-[var(--ds-fg-muted)]',
    style: { fontSize: 'var(--ds-text-sm)', lineHeight: 1.55 },
  },
  {
    id: 'eyebrow',
    role: 'Eyebrow',
    token: '--ds-text-eyebrow',
    meta: '0.72rem / +0.14em / mono',
    sample: '06 · DIAGRAMS, API TABLES AND UI PRIMITIVES',
    className: 'font-mono font-semibold uppercase text-[var(--ds-link)]',
    style: { fontSize: 'var(--ds-text-eyebrow)', letterSpacing: 'var(--ds-track-eyebrow)' },
  },
  {
    id: 'code',
    role: 'Inline Code',
    token: '--ds-text-code',
    meta: '0.8125rem / JetBrains Mono',
    sample: 'ctx.params.id',
    className: 'ds-api',
    style: { fontSize: 'var(--ds-text-code)' },
  },
  {
    id: 'metric',
    role: 'Mono Metric',
    token: '--ds-text-metric',
    meta: '1.5rem / JetBrains Mono',
    sample: '0.42ms · 128,450 req/s',
    className: 'font-mono font-semibold text-[var(--ds-fg)]',
    style: { fontSize: 'var(--ds-text-metric)', lineHeight: 1.2 },
  },
  {
    id: 'quote',
    role: 'Quote',
    token: '.ds-quote',
    meta: 'Dashed baseline underline',
    sample: 'Errors explain what failed without leaking internal paths or secrets.',
    className: 'ds-quote text-sm',
    style: {},
  },
  {
    id: 'kbd',
    role: 'Kbd',
    token: '--ds-text-kbd',
    meta: '0.72rem / keycap bezel',
    sample: 'Cmd+K',
    className: 'ds-kbd',
    style: {},
  },
] as const;

const CALLOUTS = [
  {
    id: 'info',
    title: 'Info',
    icon: Info,
    body: (
      <>
        <code className="ds-api">ctx.next()</code> remains supported as an alias; use{' '}
        <code className="ds-api">(ctx, next) =&gt; await next()</code> as the canonical pattern.
      </>
    ),
    wash: 'var(--ds-info-wash)',
    border: 'var(--ds-info-border)',
    text: 'var(--ds-info-text)',
  },
  {
    id: 'tip',
    title: 'Tip',
    icon: Lightbulb,
    body: (
      <>
        Run <code className="ds-api">nextrush routes --plain</code> or JSON output for deterministic
        route checks in CI and AI agents.
      </>
    ),
    wash: 'var(--ds-ok-wash)',
    border: 'var(--ds-ok-border)',
    text: 'var(--ds-ok-text)',
  },
  {
    id: 'gotcha',
    title: 'Gotcha',
    icon: AlertTriangle,
    body: (
      <>
        Class decorators require <code className="ds-api">experimentalDecorators: true</code>. Zero{' '}
        <code className="ds-api">reflect-metadata</code> dependency is required.
      </>
    ),
    wash: 'var(--ds-warn-wash)',
    border: 'var(--ds-warn-border)',
    text: 'var(--ds-warn-text)',
  },
  {
    id: 'security',
    title: 'Security',
    icon: ShieldAlert,
    body: (
      <>
        Production mode strips fix hints, stack traces, and internal hostnames inside{' '}
        <code className="ds-api">nextrush.error.v1</code>.
      </>
    ),
    wash: 'var(--ds-err-wash)',
    border: 'var(--ds-err-border)',
    text: 'var(--ds-err-text)',
  },
  {
    id: 'breaking',
    title: 'Breaking',
    icon: AlertCircle,
    body: (
      <>
        L1 core packages forbid <code className="ds-api">node:*</code> imports; use{' '}
        <code className="ds-api">@nextrush/form-data/disk</code> only in Bun or Node runtimes.
      </>
    ),
    wash: 'var(--ds-cls-wash)',
    border: 'var(--ds-cls-border)',
    text: 'var(--ds-cls-text)',
  },
] as const;

const MATRIX_ROWS = [
  { feature: 'Runtime-independent core', nextrush: true, hono: true, express: false, nest: false },
  { feature: 'Pure Functional + Class-Based', nextrush: true, hono: false, express: false, nest: false },
  { feature: 'Structured nextrush.error.v1', nextrush: true, hono: false, express: false, nest: false },
  { feature: 'Zero reflect-metadata DI', nextrush: true, hono: false, express: false, nest: false },
] as const;

const ACCORDION_ITEMS = [
  {
    id: 'why-separate',
    q: 'Why keep Functional and Class-Based on separate pages?',
    a: 'Mixing createRouter() and @Controller() inside one guide confuses both beginners and AI coding agents. Separate static pages and /llms-*.txt bundles keep every copy-paste snippet track-pure.',
  },
  {
    id: 'why-bun-first',
    q: 'Why is Bun #1 instead of Node.js?',
    a: 'Framework docs follow priority order: Bun -> Node -> Edge -> Lambda -> Deno. All core APIs remain pure Web Standards so switching entrypoints takes one line.',
  },
  {
    id: 'why-no-migrate',
    q: 'What happened to legacy migrate/ docs?',
    a: 'Removed for v2. Until v5 stabilizes, keeping legacy v3 migration pages inflates cognitive load and misleads search results.',
  },
] as const;

const SETUP_STEPS: readonly PipelineStepItem[] = [
  {
    id: 'scaffold',
    label: 'Scaffold a track-pure project',
    sub: 'Bun primary',
    state: 'done',
    command: 'bun create nextrush@latest my-api',
    verifyLabel: 'Template ready',
    detail: 'Pick either pure Functional (nextrush) or pure Class-Based (nextrush/class) during init.',
  },
  {
    id: 'dev',
    label: 'Start the hot-reload server',
    sub: 'Native Bun.serve',
    state: 'active',
    command: 'bun run dev',
    verifyLabel: 'Port 8080',
    detail: 'Boots toFetchHandler(app) directly on Bun with zero adapter wrapper and sub-50ms restarts.',
  },
  {
    id: 'verify',
    label: 'Inspect mounted routes',
    sub: 'Human or JSON',
    state: 'pending',
    command: 'nextrush routes --plain',
    verifyLabel: 'Exit 0',
    detail: 'Prints deterministic method, path, and handler rows without starting a network listener.',
  },
];

const ARCH_MERMAID_CHART = `flowchart LR
  subgraph L2["L2 Runtime Adapters"]
    BUN["Bun.serve (#1)"]
    NODE["Node >= 24 (#2)"]
    EDGE["Edge / Workers (#3)"]
    LAMBDA["AWS Lambda (#4)"]
  end
  subgraph L1["L1 Portable Core (Zero node:* imports)"]
    APP["createApp()"]
    TRIE["Segment Trie Router"]
    MW["Middleware Pipeline"]
    ERR["toErrorEnvelope()"]
  end
  BUN --> APP
  NODE --> APP
  EDGE --> APP
  LAMBDA --> APP
  APP --> TRIE --> MW --> ERR`;

const ARCH_AX_FALLBACK = `NextRush L2 -> L1 request boundary:
1. L2 Runtime Adapters (Bun.serve #1, Node >= 24 #2, Edge #3, AWS Lambda #4) normalize incoming events to Web Request.
2. L1 Portable Core (zero node:* imports) executes createApp() -> Segment Trie Router -> Middleware Pipeline -> toErrorEnvelope().
3. Core returns a Web Response back to the active runtime adapter.`;

const CREATE_APP_API_ROWS: readonly ApiMemberRow[] = [
  {
    name: 'env',
    type: "'development' | 'production' | 'test'",
    defaultValue: "'development'",
    behavior: 'Environment mode driving app.isProduction and error redaction posture.',
    anchor: 'api-env',
  },
  {
    name: 'proxy',
    type: 'false | number | string[]',
    defaultValue: 'false',
    behavior: 'Proxy-trust spec for ctx.ip resolution. true and 0 throw at construction via validateProxyTrust().',
    anchor: 'api-proxy',
  },
  {
    name: 'logger',
    type: 'Logger',
    defaultValue: 'NOOP_LOGGER',
    behavior: 'Custom logger implementing Logger. Pass console in development or a structured logger in production.',
    anchor: 'api-logger',
  },
  {
    name: 'router',
    type: 'Router',
    required: false,
    behavior: 'Router owned by the app. nextrush injects one automatically; pass explicitly when using @nextrush/core.',
    anchor: 'api-router',
  },
  {
    name: 'container',
    type: 'Container',
    required: false,
    behavior: 'Per-app DI container exposed via ExtensionContext.container. Injected by nextrush/class; omitted in functional apps.',
    anchor: 'api-container',
  },
  {
    name: 'fetch',
    type: 'UniversalFetchOptions',
    required: false,
    behavior: 'Options for universal toFetchHandler(app) dispatches (timeouts and unhandled error handling across Web runtimes).',
    anchor: 'api-fetch',
  },
  {
    name: 'maxBodySize',
    type: 'number',
    required: false,
    behavior: 'Positive safe integer byte limit applied to Web context body reads via WebBodySource / readStreamBounded().',
    anchor: 'api-maxBodySize',
  },
  {
    name: 'telemetry',
    type: 'TelemetryAttachment',
    required: false,
    behavior: 'Attaches a TelemetryObserver (or { observer, shutdown }) for lifecycle and request observability.',
    anchor: 'api-telemetry',
  },
];

const STATUS_ERROR_JSON = `{\n  "schema": "nextrush.error.v1",\n  "code": "RATE_LIMITED",\n  "status": 429,\n  "retryAfterMs": 1200,\n  "traceId": "tr_4b81f"\n}`;

const VALIDATION_ERROR_JSON = `{\n  "schema": "nextrush.error.v1",\n  "code": "NR_VALIDATION_FAILED",\n  "status": 422,\n  "issues": [\n    { "path": "email", "message": "Invalid email format" }\n  ]\n}`;

export function ComponentLibrary() {
  const [selectedRuntime, setSelectedRuntime] = useState<RuntimeChipInfo['id']>('bun');
  const [copyStatus, setCopyStatus] = useState<string>('');
  const [customSample, setCustomSample] = useState('');
  const [tabularNums, setTabularNums] = useState(true);
  const [openFaq, setOpenFaq] = useState<string>('why-separate');
  const [stateView, setStateView] = useState<'loading' | 'empty' | 'validation' | 'error'>('error');

  const activeRuntime =
    RUNTIME_CHIPS.find((r) => r.id === selectedRuntime) ?? RUNTIME_CHIPS[0];

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(`Copied ${label}`);
      window.setTimeout(() => setCopyStatus(''), 1700);
    } catch {
      setCopyStatus(`Clipboard unavailable for ${label}`);
      window.setTimeout(() => setCopyStatus(''), 2200);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-5 lg:grid-cols-2">
        <div
          className="flex min-w-0 flex-col gap-4 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
          style={{ boxShadow: 'var(--ds-shadow-l3)' }}
        >
          <div>
            <h3 className="text-base font-semibold text-[var(--ds-fg)]">
              Runtime priority chips (Bun to Deno)
            </h3>
            <p className="mt-1 text-xs text-[var(--ds-fg-muted)]">
              Hover, focus, or click a chip to inspect adapter and caveat. Press <kbd className="ds-kbd">Esc</kbd> to reset.
            </p>
          </div>
          <div className="flex flex-wrap gap-1">
            {RUNTIME_CHIPS.map((rt) => {
              const active = rt.id === selectedRuntime;
              return (
                <button
                  key={rt.id}
                  type="button"
                  aria-pressed={active}
                  onMouseEnter={() => setSelectedRuntime(rt.id)}
                  onFocus={() => setSelectedRuntime(rt.id)}
                  onClick={() => setSelectedRuntime(rt.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setSelectedRuntime('bun');
                  }}
                  className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg border px-1.5 py-1 font-mono text-[10.5px] font-semibold transition-all"
                  style={{
                    borderColor: active ? rt.toneVar : rt.borderVar,
                    backgroundColor: active ? rt.washVar : 'var(--ds-page)',
                    color: rt.textVar,
                    boxShadow: active ? 'var(--ds-shadow-l2)' : 'none',
                  }}
                >
                  <span
                    className="inline-flex size-4 items-center justify-center rounded border font-mono text-[9px] font-bold"
                    style={{
                      backgroundColor: rt.washVar,
                      borderColor: rt.borderVar,
                      color: rt.textVar,
                    }}
                    aria-hidden="true"
                  >
                    {rt.monogram}
                  </span>
                  <span>{rt.label}</span>
                  <span className="rounded bg-[var(--ds-card)] px-1 py-0.5 text-[9.5px] text-[var(--ds-fg-muted)]">
                    {rt.rank}
                  </span>
                </button>
              );
            })}
          </div>
          <div
            aria-live="polite"
            className="mt-auto rounded-xl border bg-[var(--ds-page)] p-3.5 text-xs"
            style={{ borderColor: activeRuntime.borderVar }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono font-semibold" style={{ color: activeRuntime.textVar }}>
                {activeRuntime.rank} {activeRuntime.label} · {activeRuntime.adapter}
              </span>
              <span className="font-mono text-[10px] uppercase text-[var(--ds-fg-subtle)]">
                Caveat
              </span>
            </div>
            <p className="mt-1 leading-relaxed text-[var(--ds-fg-secondary)]">
              {activeRuntime.caveat}
            </p>
          </div>
        </div>

        <div
          className="flex min-w-0 flex-col gap-4 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
          style={{ boxShadow: 'var(--ds-shadow-l3)' }}
        >
          <div>
            <h3 className="text-base font-semibold text-[var(--ds-fg)]">
              Canonical install pill and AX actions
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">
              Uses the single shared InstallPill component plus honest clipboard and external links.
            </p>
          </div>

          <InstallPill pkg="nextrush" />

          <div className="mt-auto space-y-2">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              AX action bar (track-pure)
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  copyText('# NextRush Getting Started\n\nBun-first quickstart...', 'Markdown')
                }
                className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                <FileText className="size-3.5" aria-hidden="true" />
                Copy .md
              </button>
              <button
                type="button"
                onClick={() => copyText('/llms-functional.txt', '/llms-functional.txt')}
                className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                <Bot className="size-3.5" aria-hidden="true" />
                Copy AI URL
              </button>
              <a
                href="https://claude.ai/new?q=Read%20https%3A%2F%2Fnextrush.dev%2Fllms-functional.txt%20and%20help%20me%20build%20a%20NextRush%20API"
                target="_blank"
                rel="noopener noreferrer"
                className="ds-focus inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                <span>Open in Claude</span>
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
              <a
                href="https://chatgpt.com/?q=Read%20https%3A%2F%2Fnextrush.dev%2Fllms-functional.txt%20and%20help%20me%20build%20a%20NextRush%20API"
                target="_blank"
                rel="noopener noreferrer"
                className="ds-focus inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                <span>Open in ChatGPT</span>
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>

      <span className="sr-only" aria-live="polite">
        {copyStatus}
      </span>

      <RuntimeDiffStrip />

      <DiagramFrame
        title="NextRush L2 adapters to L1 portable core"
        mode="mermaid"
        track="shared"
        chart={ARCH_MERMAID_CHART}
        axFallback={ARCH_AX_FALLBACK}
        legend={[
          { label: 'L1 Portable Core', tone: 'brand' },
          { label: 'Bun Primary', tone: 'ok' },
          { label: 'Web Standards Boundary', tone: 'muted' },
        ]}
        caption="Mermaid renders with strict securityLevel and live OKLCH-to-hex token bridging."
      />

      <ApiTable
        title="createApp(options?: ApplicationOptions)"
        track="shared"
        caption="Configuration options accepted by createApp()"
        rows={CREATE_APP_API_ROWS}
      />

      <div
        className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
        style={{ boxShadow: 'var(--ds-shadow-l3)' }}
      >
        <h3 className="mb-3 text-base font-semibold text-[var(--ds-fg)]">
          Semantic contract chips
        </h3>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              HTTP methods
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                ['GET', 'var(--ds-info-wash)', 'var(--ds-info-text)', 'var(--ds-info-border)'],
                ['POST', 'var(--ds-ok-wash)', 'var(--ds-ok-text)', 'var(--ds-ok-border)'],
                ['PUT', 'var(--ds-warn-wash)', 'var(--ds-warn-text)', 'var(--ds-warn-border)'],
                ['PATCH', 'var(--ds-cls-wash)', 'var(--ds-cls-text)', 'var(--ds-cls-border)'],
                ['DELETE', 'var(--ds-err-wash)', 'var(--ds-err-text)', 'var(--ds-err-border)'],
                ['OPTIONS', 'var(--ds-elevated)', 'var(--ds-fg-secondary)', 'var(--ds-line)'],
              ].map(([verb, bg, fg, bd]) => (
                <code
                  key={verb}
                  className="ds-chip border font-semibold"
                  style={{ backgroundColor: bg, color: fg, borderColor: bd }}
                >
                  {verb}
                </code>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              Status and error codes
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                ['200', 'var(--ds-ok-wash)', 'var(--ds-ok-text)'],
                ['201', 'var(--ds-ok-wash)', 'var(--ds-ok-text)'],
                ['400', 'var(--ds-warn-wash)', 'var(--ds-warn-text)'],
                ['404', 'var(--ds-err-wash)', 'var(--ds-err-text)'],
                ['429', 'var(--ds-warn-wash)', 'var(--ds-warn-text)'],
                ['500', 'var(--ds-err-wash)', 'var(--ds-err-text)'],
              ].map(([code, bg, fg]) => (
                <code
                  key={code}
                  className="ds-chip font-semibold tabular-nums"
                  style={{ backgroundColor: bg, color: fg }}
                >
                  {code}
                </code>
              ))}
              <code className="ds-chip border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]">
                nextrush.error.v1
              </code>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3 md:col-span-2 lg:col-span-1">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              Stability and guarantees
            </div>
            <div className="flex flex-wrap gap-1.5">
              <code className="ds-chip border border-[var(--ds-line)] bg-[var(--ds-card)] font-semibold text-[var(--ds-fg)]">
                v4.4.0
              </code>
              <code className="ds-chip border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]">
                Stable
              </code>
              <code className="ds-chip border border-[var(--ds-warn-border)] bg-[var(--ds-warn-wash)] text-[var(--ds-warn-text)]">
                Beta
              </code>
              <code className="ds-chip border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]">
                Deprecated
              </code>
              <code className="ds-chip border border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] text-[var(--ds-cls-text)]">
                experimentalDecorators
              </code>
              <code className="ds-chip border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] text-[var(--ds-bun-text)]">
                Zero-Dep
              </code>
              <code className="ds-chip border border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] text-[var(--ds-info-text)]">
                Web-Standard
              </code>
              <code className="ds-chip border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]">
                AX-First
              </code>
            </div>
          </div>
        </div>
      </div>

      <div
        className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
        style={{ boxShadow: 'var(--ds-shadow-l3)' }}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--ds-fg)]">
              12-role typography scale specimen
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">
              Inter and JetBrains Mono. Every row binds directly to CSS tokens.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="ds-type-sample">
              Custom typography preview text
            </label>
            <input
              id="ds-type-sample"
              type="text"
              value={customSample}
              onChange={(e) => setCustomSample(e.target.value)}
              placeholder="Type custom preview text..."
              className="ds-focus min-h-9 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-3 text-xs text-[var(--ds-fg)] placeholder:text-[var(--ds-fg-subtle)]"
            />
            <button
              type="button"
              aria-pressed={tabularNums}
              onClick={() => setTabularNums((t) => !t)}
              className="ds-focus inline-flex min-h-9 cursor-pointer items-center rounded-lg border px-3 font-mono text-xs font-medium"
              style={{
                borderColor: tabularNums ? 'var(--ds-bun-border)' : 'var(--ds-line)',
                backgroundColor: tabularNums ? 'var(--ds-bun-wash)' : 'var(--ds-page)',
                color: tabularNums ? 'var(--ds-bun-text)' : 'var(--ds-fg-muted)',
              }}
            >
              tabular-nums: {tabularNums ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        <div className="divide-y divide-[var(--ds-line-subtle)]">
          {TYPE_ROLES.map((row) => (
            <div
              key={row.id}
              className="grid gap-2 py-3 sm:grid-cols-[240px_minmax(0,1fr)] sm:items-baseline sm:gap-4"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--ds-fg)]">{row.role}</div>
                <code className="block truncate font-mono text-[10.5px] text-[var(--ds-link)]">
                  {row.token}
                </code>
                <span className="block font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                  {row.meta}
                </span>
              </div>
              <div className="min-w-0 overflow-x-auto">
                <span
                  className={`${row.className} ${tabularNums ? 'tabular-nums' : 'normal-nums'}`}
                  style={row.style}
                >
                  {customSample.trim() && row.id !== 'kbd' ? customSample : row.sample}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div
          className="space-y-2.5 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5 lg:self-start"
          style={{ boxShadow: 'var(--ds-shadow-l3)' }}
        >
          <h3 className="mb-3 text-base font-semibold text-[var(--ds-fg)]">
            5 semantic callouts
          </h3>
          {CALLOUTS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.id}
                className="ds-pastel-card flex items-start gap-3 rounded-xl border px-3.5 py-3 text-xs leading-relaxed"
                style={{
                  '--ds-card-tint': item.text,
                  backgroundColor: item.wash,
                  borderColor: item.border,
                } as React.CSSProperties}
              >
                <span
                  className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border"
                  style={{
                    backgroundColor: 'var(--ds-card)',
                    borderColor: item.border,
                    color: item.text,
                  }}
                  aria-hidden="true"
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <span
                    className="font-mono text-[10.5px] font-bold uppercase tracking-wider"
                    style={{ color: item.text }}
                  >
                    {item.title}
                  </span>
                  <p className="mt-0.5 text-[var(--ds-fg-secondary)]">{item.body}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <div
            className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
            style={{ boxShadow: 'var(--ds-shadow-l3)' }}
          >
            <h3 className="mb-3 text-base font-semibold text-[var(--ds-fg)]">
              3-step Bun quickstart (PipelineStepper setup variant)
            </h3>
            <PipelineStepper
              variant="setup"
              steps={SETUP_STEPS}
              label="Bun quickstart setup workflow"
            />
          </div>

          <div
            className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
            style={{ boxShadow: 'var(--ds-shadow-l3)' }}
          >
            <h3 className="mb-3 text-base font-semibold text-[var(--ds-fg)]">
              Smooth CSS-grid disclosures
            </h3>
            <div className="divide-y divide-[var(--ds-line-subtle)]">
              {ACCORDION_ITEMS.map((faq) => {
                const open = openFaq === faq.id;
                return (
                  <div key={faq.id}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenFaq(open ? '' : faq.id)}
                      className="ds-focus flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 py-2.5 text-left text-xs font-semibold text-[var(--ds-fg)]"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className="size-4 shrink-0 text-[var(--ds-fg-muted)] transition-transform duration-200"
                        style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
                        aria-hidden="true"
                      />
                    </button>
                    <div className="ds-disclosure-panel" data-open={open}>
                      <div className="ds-disclosure-inner">
                        <p className="pb-3 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                          {faq.a}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div
          className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
          style={{ boxShadow: 'var(--ds-shadow-l3)' }}
        >
          <h3 className="mb-1 text-base font-semibold text-[var(--ds-fg)]">
            Borderless comparison matrix
          </h3>
          <p className="mb-3 text-xs text-[var(--ds-fg-muted)]">
            Illustrative capability matrix using non-color icons to mark support.
          </p>
          <div className="ds-thin-scroll w-full max-w-full overflow-x-auto">
            <table className="w-full min-w-[440px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--ds-line)] font-mono text-[11px] text-[var(--ds-fg-muted)]">
                  <th className="py-2 pr-3 font-medium">Capability</th>
                  <th className="px-2 py-2 text-center font-semibold text-[var(--ds-fn-text)]">NextRush</th>
                  <th className="px-2 py-2 text-center font-medium">Hono</th>
                  <th className="px-2 py-2 text-center font-medium">Express</th>
                  <th className="px-2 py-2 text-center font-medium">NestJS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ds-line-subtle)]">
                {MATRIX_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <td className="py-2.5 pr-3 text-[var(--ds-fg)]">{row.feature}</td>
                    {[row.nextrush, row.hono, row.express, row.nest].map((val, idx) => (
                      <td key={`${row.feature}-${idx}`} className="px-2 py-2.5 text-center">
                        {val ? (
                          <span className="inline-flex size-5 items-center justify-center rounded-full bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]">
                            <Check className="size-3" aria-hidden="true" />
                            <span className="sr-only">Yes</span>
                          </span>
                        ) : (
                          <span className="inline-flex size-5 items-center justify-center text-[var(--ds-fg-subtle)]">
                            <Minus className="size-3" aria-hidden="true" />
                            <span className="sr-only">No</span>
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div
          className="flex min-w-0 flex-col gap-3 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
          style={{ boxShadow: 'var(--ds-shadow-l3)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-[var(--ds-fg)]">Feedback states</h3>
            <fieldset className="m-0 flex flex-wrap rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <legend className="sr-only">Preview UI feedback state</legend>
              {(['loading', 'empty', 'validation', 'error'] as const).map((st) => {
                const active = stateView === st;
                const toneStyle = !active
                  ? { backgroundColor: 'transparent', borderColor: 'transparent', color: 'var(--ds-fg-muted)' }
                  : st === 'error'
                    ? { backgroundColor: 'var(--ds-err-wash)', borderColor: 'var(--ds-err-border)', color: 'var(--ds-err-text)' }
                    : st === 'validation'
                      ? { backgroundColor: 'var(--ds-warn-wash)', borderColor: 'var(--ds-warn-border)', color: 'var(--ds-warn-text)' }
                      : st === 'loading'
                        ? { backgroundColor: 'var(--ds-info-wash)', borderColor: 'var(--ds-info-border)', color: 'var(--ds-info-text)' }
                        : { backgroundColor: 'var(--ds-card)', borderColor: 'var(--ds-line)', color: 'var(--ds-fg)' };
                return (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStateView(st)}
                    className="ds-focus min-h-7 cursor-pointer rounded-md border px-2 font-mono text-[11px] font-medium capitalize transition-colors"
                    style={toneStyle}
                  >
                    {st}
                  </button>
                );
              })}
            </fieldset>
          </div>

          <div
            className="flex flex-1 flex-col justify-center"
            aria-live="polite"
          >
            {stateView === 'loading' ? (
              <div
                className="space-y-2.5 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-4"
                aria-label="Loading routes"
              >
                <div className="ds-skeleton h-4 w-2/5 rounded" />
                <div className="ds-skeleton h-3 w-full rounded" />
                <div className="ds-skeleton h-3 w-4/5 rounded" />
                <div className="ds-skeleton h-8 w-28 rounded-lg" />
              </div>
            ) : stateView === 'empty' ? (
              <div className="space-y-2 rounded-xl border border-dashed border-[var(--ds-line)] bg-[var(--ds-page)] p-5 text-center">
                <p className="text-sm font-semibold text-[var(--ds-fg)]">No matching routes</p>
                <p className="text-xs text-[var(--ds-fg-muted)]">
                  Register a route via <code className="ds-api">app.get()</code> or reset filters.
                </p>
                <button
                  type="button"
                  onClick={() => setStateView('loading')}
                  className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 text-xs font-medium text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  Reload preview
                </button>
              </div>
            ) : stateView === 'validation' ? (
              <div className="overflow-hidden rounded-xl border border-[var(--ds-warn-border)] bg-[var(--ds-card)]">
                <div
                  className="flex items-center justify-between border-b border-[var(--ds-warn-border)] px-3 py-1.5 font-mono text-[10.5px] font-semibold"
                  style={{ backgroundColor: 'var(--ds-warn-wash)', color: 'var(--ds-warn-text)' }}
                >
                  <span>422 VALIDATION_ERROR</span>
                  <span>nextrush.error.v1</span>
                </div>
                <pre className="ds-thin-scroll m-0 overflow-x-auto bg-[var(--ds-card)] p-3 font-mono text-[11.5px] leading-relaxed">
                  <code>
                    <HighlightedBlock code={VALIDATION_ERROR_JSON} mode="json" />
                  </code>
                </pre>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-[var(--ds-err-border)] bg-[var(--ds-card)]">
                <div
                  className="flex items-center justify-between border-b border-[var(--ds-err-border)] px-3 py-1.5 font-mono text-[10.5px] font-semibold"
                  style={{ backgroundColor: 'var(--ds-err-wash)', color: 'var(--ds-err-text)' }}
                >
                  <span>429 RATE_LIMITED</span>
                  <span>nextrush.error.v1</span>
                </div>
                <pre className="ds-thin-scroll m-0 overflow-x-auto bg-[var(--ds-card)] p-3 font-mono text-[11.5px] leading-relaxed">
                  <code>
                    <HighlightedBlock code={STATUS_ERROR_JSON} mode="json" />
                  </code>
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

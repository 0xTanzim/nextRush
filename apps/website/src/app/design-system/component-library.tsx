'use client';

import {
  AlertCircle,
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Info,
  Lightbulb,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { HighlightedBlock } from '@/components/visuals';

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
    caveat: 'Zero node:* imports in L1 core. Disk uploads require Node/Bun.',
  },
  {
    id: 'lambda',
    rank: '#4',
    monogram: 'λ',
    label: 'Lambda',
    toneVar: 'var(--ds-warn)',
    textVar: 'var(--ds-warn-text)',
    washVar: 'var(--ds-warn-wash)',
    borderVar: 'var(--ds-warn-border)',
    adapter: '@nextrush/adapter-serverless',
    caveat: 'Wraps API Gateway events into Web Request/Response objects.',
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

type PmId = 'bun' | 'pnpm' | 'npm' | 'yarn';
type InstallMode = 'add' | 'create';

const PM_COMMANDS: Record<PmId, Record<InstallMode, string>> = {
  bun: { add: 'bun add nextrush', create: 'bun create nextrush@latest' },
  pnpm: { add: 'pnpm add nextrush', create: 'pnpm create nextrush@latest' },
  npm: { add: 'npm install nextrush', create: 'npm create nextrush@latest' },
  yarn: { add: 'yarn add nextrush', create: 'yarn create nextrush' },
};

const PM_ORDER: readonly PmId[] = ['bun', 'pnpm', 'npm', 'yarn'] as const;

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
    sample: 'Zero magic, total clarity.',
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
    sample: 'Routing & constraints',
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
    sample: 'Verified against packages/nextrush@4.4.0 on Node >= 24 and Bun.',
    className: 'text-[var(--ds-fg-muted)]',
    style: { fontSize: 'var(--ds-text-sm)', lineHeight: 1.55 },
  },
  {
    id: 'eyebrow',
    role: 'Eyebrow',
    token: '--ds-text-eyebrow',
    meta: '0.72rem / +0.14em / mono',
    sample: '06 · CHIPS, TYPE & DOCS PRIMITIVES',
    className: 'font-mono font-semibold uppercase text-[var(--ds-link)]',
    style: { fontSize: 'var(--ds-text-eyebrow)', letterSpacing: 'var(--ds-track-eyebrow)' },
  },
  {
    id: 'code',
    role: 'Inline Code',
    token: '--ds-text-code',
    meta: '0.8125rem / Geist Mono',
    sample: 'ctx.params.id',
    className: 'ds-api',
    style: { fontSize: 'var(--ds-text-code)' },
  },
  {
    id: 'metric',
    role: 'Mono Metric',
    token: '--ds-text-metric',
    meta: '1.5rem / Geist Mono',
    sample: '0.42ms · 128,450 req/s',
    className: 'font-mono font-semibold text-[var(--ds-fg)]',
    style: { fontSize: 'var(--ds-text-metric)', lineHeight: 1.2 },
  },
  {
    id: 'quote',
    role: 'Quote',
    token: '.ds-quote',
    meta: 'Dashed baseline underline',
    sample: 'Errors teach without leaking internal paths or secrets.',
    className: 'ds-quote text-sm',
    style: {},
  },
  {
    id: 'kbd',
    role: 'Kbd',
    token: '--ds-text-kbd',
    meta: '0.72rem / keycap bezel',
    sample: '⌘K',
    className: 'ds-kbd',
    style: {},
  },
] as const;

const CALLOUTS = [
  {
    id: 'info',
    title: 'Info',
    icon: Info,
    body: 'ctx.next() remains supported as an alias; teach (ctx, next) => await next() as the canonical pattern.',
    wash: 'var(--ds-info-wash)',
    border: 'var(--ds-info-border)',
    text: 'var(--ds-info-text)',
  },
  {
    id: 'tip',
    title: 'Tip',
    icon: Lightbulb,
    body: 'Run nextrush routes --plain or JSON output for deterministic route checks in CI and AI agents.',
    wash: 'var(--ds-ok-wash)',
    border: 'var(--ds-ok-border)',
    text: 'var(--ds-ok-text)',
  },
  {
    id: 'gotcha',
    title: 'Gotcha',
    icon: AlertTriangle,
    body: 'Class decorators require experimentalDecorators: true — zero reflect-metadata dependency is required.',
    wash: 'var(--ds-warn-wash)',
    border: 'var(--ds-warn-border)',
    text: 'var(--ds-warn-text)',
  },
  {
    id: 'security',
    title: 'Security',
    icon: ShieldAlert,
    body: 'Production mode strips fix hints, stack traces, and internal hostnames inside nextrush.error.v1.',
    wash: 'var(--ds-err-wash)',
    border: 'var(--ds-err-border)',
    text: 'var(--ds-err-text)',
  },
  {
    id: 'breaking',
    title: 'Breaking',
    icon: AlertCircle,
    body: 'L1 core packages forbid node:* imports; use @nextrush/form-data/disk only in Bun or Node runtimes.',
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
    a: 'Framework docs follow priority order: Bun → Node → Edge → Lambda → Deno. All core APIs remain pure Web Standards so switching entrypoints takes one line.',
  },
  {
    id: 'why-no-migrate',
    q: 'What happened to migrate/ docs?',
    a: 'Removed for v2. Until v5 stabilizes, keeping legacy v3 migration pages inflates cognitive load and misleads AI search results.',
  },
] as const;

const STATUS_ERROR_JSON = `{\n  "schema": "nextrush.error.v1",\n  "code": "RATE_LIMITED",\n  "status": 429,\n  "retryAfterMs": 1200,\n  "traceId": "tr_4b81f"\n}`;

export function ComponentLibrary() {
  const [selectedRuntime, setSelectedRuntime] = useState<RuntimeChipInfo['id']>('bun');
  const [pm, setPm] = useState<PmId>('bun');
  const [installMode, setInstallMode] = useState<InstallMode>('add');
  const [copyStatus, setCopyStatus] = useState<string>('');
  const [customSample, setCustomSample] = useState('');
  const [tabularNums, setTabularNums] = useState(true);
  const [openFaq, setOpenFaq] = useState<string>('why-separate');
  const [stateView, setStateView] = useState<'loading' | 'empty' | 'error'>('error');

  const activeRuntime =
    RUNTIME_CHIPS.find((r) => r.id === selectedRuntime) ?? RUNTIME_CHIPS[0];
  const installCmd = PM_COMMANDS[pm][installMode];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedRuntime('bun');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
              Runtime Priority Chips (Bun → Deno)
            </h3>
            <p className="mt-1 text-xs text-[var(--ds-fg-muted)]">
              Hover, focus, or click a chip to inspect adapter &amp; caveat. Press <kbd className="ds-kbd">Esc</kbd> to reset.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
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
                  className="ds-focus inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold transition-all"
                  style={{
                    borderColor: active ? rt.toneVar : rt.borderVar,
                    backgroundColor: active ? rt.washVar : 'var(--ds-page)',
                    color: rt.textVar,
                    boxShadow: active ? 'var(--ds-shadow-l2)' : 'none',
                  }}
                >
                  <span
                    className="inline-flex size-5 items-center justify-center rounded font-mono text-[10px] font-bold"
                    style={{
                      backgroundColor: rt.toneVar,
                      color: rt.id === 'deno' ? 'var(--ds-page)' : 'white',
                    }}
                    aria-hidden="true"
                  >
                    {rt.monogram}
                  </span>
                  <span>{rt.label}</span>
                  <span className="rounded bg-[var(--ds-card)] px-1.5 py-0.5 text-[10px] text-[var(--ds-fg-muted)]">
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-[var(--ds-fg)]">
                Package Manager Install Pill
              </h3>
              <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">
                Priority order: bun → pnpm → npm → yarn
              </p>
            </div>
            <fieldset className="m-0 flex rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <legend className="sr-only">Install mode</legend>
              {(['add', 'create'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={installMode === m}
                  onClick={() => setInstallMode(m)}
                  className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-medium"
                  style={{
                    backgroundColor: installMode === m ? 'var(--ds-elevated)' : 'transparent',
                    color: installMode === m ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                  }}
                >
                  {m === 'add' ? 'Add' : 'Create'}
                </button>
              ))}
            </fieldset>
          </div>

          <div
            className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
            style={{ boxShadow: 'var(--ds-inner-well)' }}
          >
            <div className="flex flex-wrap items-center gap-1 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-2 py-1.5">
              {PM_ORDER.map((id) => {
                const active = pm === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPm(id)}
                    className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-xs font-semibold transition-colors"
                    style={{
                      backgroundColor: active
                        ? id === 'bun'
                          ? 'var(--ds-bun-wash)'
                          : 'var(--ds-elevated)'
                        : 'transparent',
                      color: active
                        ? id === 'bun'
                          ? 'var(--ds-bun-text)'
                          : 'var(--ds-fg)'
                        : 'var(--ds-fg-muted)',
                    }}
                  >
                    {id}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 font-mono text-sm">
              <code className="ds-thin-scroll overflow-x-auto whitespace-nowrap text-[var(--ds-fg)]">
                <span className="mr-2 select-none text-[var(--ds-bun-text)]">$</span>
                {installCmd}
              </code>
              <button
                type="button"
                onClick={() => copyText(installCmd, installCmd)}
                aria-label={`Copy ${installCmd}`}
                className="ds-focus inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs font-medium text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
              >
                {copyStatus === `Copied ${installCmd}` ? (
                  <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5" aria-hidden="true" />
                )}
                {copyStatus === `Copied ${installCmd}` ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div className="mt-auto space-y-2">
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              AX Action Bar (Track-Pure)
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                { label: 'Copy .md', icon: FileText, payload: '# NextRush Getting Started\n\nBun-first quickstart...' },
                { label: 'Copy for AI', icon: Bot, payload: '/llms-functional.txt' },
                { label: 'Open in Claude', icon: Sparkles, payload: 'https://claude.ai/new?q=Read%20nextrush%20llms-functional.txt' },
                { label: 'Open in ChatGPT', icon: Sparkles, payload: 'https://chatgpt.com/?q=Read%20nextrush%20llms-functional.txt' },
              ].map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.label}
                    type="button"
                    onClick={() => copyText(action.payload, action.label)}
                    className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
                  >
                    <Icon className="size-3.5" aria-hidden="true" />
                    {action.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <span className="sr-only" aria-live="polite">
        {copyStatus}
      </span>

      <div
        className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
        style={{ boxShadow: 'var(--ds-shadow-l3)' }}
      >
        <h3 className="mb-3 text-base font-semibold text-[var(--ds-fg)]">
          Semantic Contract Chips
        </h3>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
            <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              HTTP Methods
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
              Status &amp; Error Codes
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
              Stability &amp; Guarantees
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
              12-Role Typography Scale Specimen
            </h3>
            <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">
              Geist + Geist Mono only — zero extra font bytes. Every row binds directly to CSS tokens.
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
              className="grid gap-2 py-3 sm:grid-cols-[190px_minmax(0,1fr)] sm:items-baseline sm:gap-4"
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
          className="space-y-2.5 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
          style={{ boxShadow: 'var(--ds-shadow-l3)' }}
        >
          <h3 className="mb-3 text-base font-semibold text-[var(--ds-fg)]">
            5 Semantic Callouts
          </h3>
          {CALLOUTS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.id}
                className="flex gap-3 rounded-xl border-l-[3px] px-3.5 py-2.5 text-xs leading-relaxed"
                style={{
                  backgroundColor: item.wash,
                  borderLeftColor: item.text,
                }}
              >
                <Icon
                  className="mt-0.5 size-4 shrink-0"
                  style={{ color: item.text }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <span className="font-mono font-bold uppercase tracking-wider" style={{ color: item.text }}>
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
              3-Step Bun Quickstart Rail
            </h3>
            <ol className="space-y-3">
              {[
                ['1', 'bun create nextrush@latest my-api', 'Scaffold pure Functional or Class track.'],
                ['2', 'bun run dev', 'Starts native Bun.serve with hot reload.'],
                ['3', 'nextrush routes --plain', 'Verify mounted routes for humans & AI.'],
              ].map(([n, cmd, desc]) => (
                <li key={n} className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--ds-bun-wash)] font-mono text-xs font-bold tabular-nums text-[var(--ds-bun-text)]">
                    {n}
                  </span>
                  <div className="min-w-0">
                    <code className="ds-api">{cmd}</code>
                    <p className="mt-1 text-xs text-[var(--ds-fg-muted)]">{desc}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div
            className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
            style={{ boxShadow: 'var(--ds-shadow-l3)' }}
          >
            <h3 className="mb-3 text-base font-semibold text-[var(--ds-fg)]">
              Smooth CSS-Grid Disclosures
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
            Borderless Comparison Matrix
          </h3>
          <p className="mb-3 text-xs text-[var(--ds-fg-muted)]">
            Illustrative capability matrix — non-color icons carry meaning cleanly.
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
                          <span className="font-mono text-[var(--ds-fg-subtle)]">
                            —<span className="sr-only">No</span>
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
            <h3 className="text-base font-semibold text-[var(--ds-fg)]">Feedback States</h3>
            <fieldset className="m-0 flex rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <legend className="sr-only">Preview UI feedback state</legend>
              {(['loading', 'empty', 'error'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  aria-pressed={stateView === st}
                  onClick={() => setStateView(st)}
                  className="ds-focus min-h-7 cursor-pointer rounded-md px-2 font-mono text-[11px] capitalize"
                  style={{
                    backgroundColor: stateView === st ? 'var(--ds-elevated)' : 'transparent',
                    color: stateView === st ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                  }}
                >
                  {st}
                </button>
              ))}
            </fieldset>
          </div>

          <div
            className="flex flex-1 flex-col justify-center rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-4"
            aria-live="polite"
          >
            {stateView === 'loading' ? (
              <div className="space-y-2.5" aria-label="Loading routes">
                <div className="ds-skeleton h-4 w-2/5 rounded" />
                <div className="ds-skeleton h-3 w-full rounded" />
                <div className="ds-skeleton h-3 w-4/5 rounded" />
                <div className="ds-skeleton h-8 w-28 rounded-lg" />
              </div>
            ) : stateView === 'empty' ? (
              <div className="space-y-2 text-center">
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
            ) : (
              <pre className="ds-thin-scroll overflow-x-auto rounded-lg border border-[var(--ds-err-border)] bg-[var(--ds-code)] p-3 font-mono text-[11.5px] leading-relaxed">
                <code>
                  <HighlightedBlock code={STATUS_ERROR_JSON} mode="json" />
                </code>
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

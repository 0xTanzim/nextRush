'use client';

import { Logo } from '@/components/logo';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Boxes,
  Check,
  Code2,
  Compass,
  Copy,
  Eye,
  EyeOff,
  Layers,
  LifeBuoy,
  Moon,
  Play,
  Shield,
  Sun,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import {
  CodeWorkbench,
  HighlightedBlock,
  HighlightedLine,
  MotionStage,
  TerminalPreview,
} from '@/components/visuals';
import { ComponentLibrary } from './component-library';
import { SimulationLab } from './simulation-lab';

function useIsMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

const SURFACES = [
  { name: '--ds-code', light: 'oklch(0.950 0.004 62)', dark: 'oklch(0.130 0.004 62)', tick: 'Well', role: 'Recessed code & CLI cavity', shadow: 'var(--ds-inner-well)' },
  { name: '--ds-sidebar', light: 'oklch(0.964 0.004 64)', dark: 'oklch(0.188 0.005 62)', tick: '+2px', role: '5-section navigation rail', shadow: 'var(--ds-shadow-l2)' },
  { name: '--ds-page', light: 'oklch(0.986 0.003 66)', dark: 'oklch(0.156 0.004 62)', tick: 'Base', role: 'Warm stone / carbon canvas', shadow: 'none' },
  { name: '--ds-card', light: 'oklch(1 0 0)', dark: 'oklch(0.218 0.005 62)', tick: '+6px', role: 'Primary reading plane', shadow: 'var(--ds-shadow-l3)' },
  { name: '--ds-elevated', light: 'oklch(0.996 0.002 66)', dark: 'oklch(0.260 0.006 62)', tick: '+16px', role: 'Active tab & lifted popover', shadow: 'var(--ds-shadow-l4)' },
] as const;

const SWATCHES = [
  { token: '--ds-brand-oklch', label: 'Brand Logo', note: 'Exact #F16913 (h=45°)' },
  { token: '--ds-brand-solid', label: 'Primary CTA', note: 'Espresso ink on Dark!' },
  { token: '--ds-fn', label: 'ƒ Functional', note: 'Signal Ember (h=46°)' },
  { token: '--ds-cls', label: '@ Class-Based', note: 'Editorial Iris (h=286°)' },
  { token: '--ds-bun', label: '#1 Bun Priority', note: 'Jade-Teal (h=176°)' },
  { token: '--ds-ok', label: 'Success 2xx', note: 'Clear Green (h=146°)' },
  { token: '--ds-warn', label: 'Warning', note: 'Ochre Gold (h=74°)' },
  { token: '--ds-err', label: 'Error / 401', note: 'Vermilion (h=22°)' },
] as const;

const HUE_STRIP = [
  { label: 'Err', h: '22°', color: 'var(--ds-err)' },
  { label: 'Brand', h: '45°', color: 'var(--ds-brand-oklch)' },
  { label: 'Warn', h: '74°', color: 'var(--ds-warn)' },
  { label: 'Ok', h: '146°', color: 'var(--ds-ok)' },
  { label: 'Bun', h: '176°', color: 'var(--ds-bun)' },
  { label: 'Info', h: '236°', color: 'var(--ds-info)' },
  { label: 'Class', h: '286°', color: 'var(--ds-cls)' },
] as const;

const CODE_RUNTIMES = [
  {
    id: 'bun',
    label: 'Bun (#1)',
    file: 'src/index.ts',
    latency: '0.4ms',
    response: '{\n  "ok": true,\n  "runtime": "bun",\n  "status": 200\n}',
    lines: [
      { n: 1, text: "import { createApp, createRouter } from 'nextrush';", tag: 1 },
      { n: 2, text: 'const app = createApp();', tag: 0 },
      { n: 3, text: 'const api = createRouter();', tag: 0 },
      { n: 4, text: "api.get('/health', (ctx) => ctx.json({ ok: true }));", tag: 2 },
      { n: 5, text: "app.route('/api', api);", tag: 0 },
      { n: 6, text: 'export default { port: 8080, fetch: app.fetch };', tag: 3 },
    ],
    legend: [
      'Pure Web-Standard core — zero third-party runtime deps.',
      'Explicit route registration with segment-trie matching.',
      'Native Bun server export — zero adapter overhead.',
    ],
  },
  {
    id: 'node',
    label: 'Node (#2)',
    file: 'src/index.ts',
    latency: '0.9ms',
    response: '{\n  "ok": true,\n  "runtime": "node",\n  "status": 200\n}',
    lines: [
      { n: 1, text: "import { createApp, createRouter, serve } from 'nextrush';", tag: 1 },
      { n: 2, text: 'const app = createApp();', tag: 0 },
      { n: 3, text: 'const api = createRouter();', tag: 0 },
      { n: 4, text: "api.get('/health', (ctx) => ctx.json({ ok: true }));", tag: 2 },
      { n: 5, text: "app.route('/api', api);", tag: 0 },
      { n: 6, text: 'await serve(app, { port: 8080 });', tag: 3 },
    ],
    legend: [
      'Bundled Node 24+ adapter directly in the main entry.',
      'Identical handler & router code across every runtime.',
      'Graceful SIGTERM drain managed by serve().',
    ],
  },
  {
    id: 'edge',
    label: 'Edge (#3)',
    file: 'src/worker.ts',
    latency: '0.5ms',
    response: '{\n  "ok": true,\n  "runtime": "edge",\n  "status": 200\n}',
    lines: [
      { n: 1, text: "import { createApp, createRouter } from '@nextrush/core';", tag: 1 },
      { n: 2, text: 'const app = createApp();', tag: 0 },
      { n: 3, text: 'const api = createRouter();', tag: 0 },
      { n: 4, text: "api.get('/health', (ctx) => ctx.json({ ok: true }));", tag: 2 },
      { n: 5, text: "app.route('/api', api);", tag: 0 },
      { n: 6, text: 'export default { fetch: app.fetch };', tag: 3 },
    ],
    legend: [
      'Zero node:* imports enforced in CI for edge portability.',
      'Same Request/Response contract without Node polyfills.',
      'Deploys directly to Cloudflare Workers & Vercel Edge.',
    ],
  },
  {
    id: 'lambda',
    label: 'Lambda (#4)',
    file: 'src/handler.ts',
    latency: '1.4ms',
    response: '{\n  "ok": true,\n  "runtime": "lambda",\n  "status": 200\n}',
    lines: [
      { n: 1, text: "import { createLambdaHandler } from '@nextrush/adapter-serverless';", tag: 1 },
      { n: 2, text: "import { app } from './app';", tag: 2 },
      { n: 3, text: 'export const handler = createLambdaHandler(app);', tag: 3 },
    ],
    legend: [
      'Thin serverless wrapper maps API Gateway events to Request.',
      'Your app.ts stays untouched and testable locally in Bun.',
      'Cold-start friendly with zero DI required.',
    ],
  },
  {
    id: 'deno',
    label: 'Deno (#5)',
    file: 'main.ts',
    latency: '0.8ms',
    response: '{\n  "ok": true,\n  "runtime": "deno",\n  "status": 200\n}',
    lines: [
      { n: 1, text: "import { app } from './app.ts';", tag: 1 },
      { n: 2, text: 'Deno.serve({ port: 8080 }, app.fetch);', tag: 3 },
    ],
    legend: [
      'Pure Web Standards mean Deno works with one line.',
      'Listed last by framework runtime priority order.',
      'Same error envelope and middleware behavior.',
    ],
  },
] as const;

const FUNCTIONAL_SNIPPET = `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const users = createRouter();

users.get('/:id', (ctx) => {
  return ctx.json({ id: ctx.params.id });
});

app.route('/users', users);`;

const CLASS_SNIPPET = `import { Controller, Get, Param } from 'nextrush/class';

@Controller('/users')
export class UsersController {
  @Get('/:id')
  findOne(@Param('id') id: string) {
    return { id }; // auto-JSON
  }
}`;

const FRAMEWORKS = [
  { name: 'Next.js', status: 'Ready', note: 'App Router route.ts adapter', active: true },
  { name: 'Remix / RR7', status: 'Slot ready', note: 'Drop-in loader/action guide', active: false },
  { name: 'Astro', status: 'Slot ready', note: 'API endpoint integration slot', active: false },
  { name: 'SvelteKit', status: 'Slot ready', note: '+server.ts Web Request bridge', active: false },
  { name: 'TanStack Start', status: 'Slot ready', note: 'Server route handler slot', active: false },
] as const;

const GETTING_STARTED_PAGES = [
  { n: '01', title: 'Overview', desc: 'NextRush in one visual map — 3D flight, style picker, runtimes, and AX architecture.', wide: true },
  { n: '02', title: 'Installation', desc: 'Bun-first setup with pnpm, npm, and yarn right beside it.', wide: false },
  { n: '03', title: 'Quick Start', desc: '30-second working API + real error envelope check.', wide: false },
  { n: '04', title: 'Runtimes', desc: 'What Bun, Node, Edge, Lambda, and Deno each actually do.', wide: false },
  { n: '05', title: 'Frameworks', desc: 'Pluggable Next.js today — Remix, Astro, SvelteKit ready.', wide: false },
  { n: '06', title: 'CLI Showcase', desc: 'Interactive terminal: human --plain vs agent JSON output.', wide: false },
  { n: '07', title: 'Compare', desc: 'Honest matrix + real benchmark data from this repo.', wide: false },
] as const;

const SIDEBAR_SECTIONS = [
  { icon: Compass, label: 'Getting Started', count: '7', tint: 'var(--ds-bun-text)' },
  { icon: BookOpen, label: 'Learn · ƒ Functional', count: '6', tint: 'var(--ds-fn-text)' },
  { icon: Layers, label: 'Learn · @ Class-Based', count: '8', tint: 'var(--ds-cls-text)' },
  { icon: Code2, label: 'Examples (Pure Tracks)', count: '16', tint: 'var(--ds-info-text)' },
  { icon: Boxes, label: 'Reference & Errors', count: '41', tint: 'var(--ds-fg-muted)' },
  { icon: LifeBuoy, label: 'Support', count: '3', tint: 'var(--ds-fg-muted)' },
] as const;

export function DesignSystemPreview() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useIsMounted();
  const isDark = mounted && resolvedTheme === 'dark';

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeRuntimeTab, setActiveRuntimeTab] = useState('bun');
  const [activeLegend, setActiveLegend] = useState<number>(1);
  const [runPulse, setRunPulse] = useState(0);
  const [errorMode, setErrorMode] = useState<'dev' | 'prod'>('dev');
  const [shutterKey, setShutterKey] = useState(0);

  const selectedCode = CODE_RUNTIMES.find((r) => r.id === activeRuntimeTab) ?? CODE_RUNTIMES[0];

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1500);
    } catch {
      setCopiedKey(null);
    }
  };

  const toggleErrorMode = () => {
    setErrorMode((m) => (m === 'dev' ? 'prod' : 'dev'));
    setShutterKey((k) => k + 1);
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--ds-page)] text-[var(--ds-fg)]">
      <header
        className="sticky top-0 z-40 h-14 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'var(--ds-glass)',
          borderColor: 'var(--ds-glass-border)',
        }}
      >
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="ds-focus inline-flex shrink-0 items-center gap-2 rounded-lg px-1.5 py-1 text-sm font-semibold text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              <Logo className="size-5 shrink-0" aria-hidden="true" />
              <span>NextRush</span>
            </Link>
            <span className="hidden rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ds-fg-muted)] sm:inline-flex">
              Design System v6.0 · Visual Learning
            </span>
          </div>

          <nav aria-label="Preview sections" className="hidden items-center gap-1 lg:flex">
            {[
              ['#tokens', 'Tokens'],
              ['#motion', 'Flight'],
              ['#simulations', 'Simulations'],
              ['#tracks', 'Fn vs Class'],
              ['#code', 'Workbench'],
              ['#components', 'Components'],
              ['#architecture', 'IA & CLI'],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="ds-focus rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--ds-fg-muted)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                {label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="ds-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              {isDark ? <Sun className="size-4" aria-hidden="true" /> : <Moon className="size-4" aria-hidden="true" />}
            </button>
            <Link
              href="/docs"
              className="ds-focus hidden min-h-9 items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 text-xs font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)] sm:inline-flex"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Current Docs
            </Link>
          </div>
        </div>
      </header>

      <main className="relative">
        <section className="relative overflow-hidden border-b border-[var(--ds-line-subtle)]">
          <div className="ds-v4-hero-glow pointer-events-none absolute inset-0" aria-hidden="true" />
          <div className="ds-v4-grid-bg pointer-events-none absolute inset-0 opacity-65" aria-hidden="true" />
          <svg
            aria-hidden="true"
            viewBox="0 0 600 420"
            className="pointer-events-none absolute right-[-60px] top-0 hidden h-full w-[520px] opacity-35 lg:block"
          >
            <defs>
              <linearGradient id="ds-hero-arc" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--ds-brand-oklch)" stopOpacity="0.65" />
                <stop offset="55%" stopColor="var(--ds-cls)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--ds-bun)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M120 -40 C260 120, 420 140, 580 390" fill="none" stroke="url(#ds-hero-arc)" strokeWidth="1.5" />
            <path d="M60 10 C220 170, 390 190, 560 440" fill="none" stroke="url(#ds-hero-arc)" strokeWidth="1" opacity="0.65" />
            <path d="M190 -50 C310 90, 460 110, 610 340" fill="none" stroke="url(#ds-hero-arc)" strokeWidth="1" opacity="0.45" />
          </svg>

          <div className="relative mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-3 py-1 font-mono text-xs font-medium text-[var(--ds-bun-text)]">
                <span className="size-1.5 rounded-full bg-[var(--ds-bun)]" aria-hidden="true" />
                Bun-first · Node · Edge · Lambda · Deno
              </span>
              <span className="rounded-full border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 py-1 font-mono text-xs text-[var(--ds-fg-muted)]">
                Whisper-warm stone &amp; carbon · P3 gamut
              </span>
            </div>

            <h1 className="max-w-3xl text-4xl font-semibold tracking-[-0.032em] text-[var(--ds-fg)] sm:text-5xl lg:text-[3.6rem] lg:leading-[1.05]">
              Calm precision,{' '}
              <span style={{ color: 'var(--ds-fn-text)' }}>alive</span> in motion.
            </h1>

            <p className="mt-5 max-w-[62ch] text-base leading-[1.7] text-[var(--ds-fg-secondary)] sm:text-lg">
              Optical OKLCH baseline pairing whisper-warm graphite with the canonical{' '}
              <span className="ds-swatch-inline">#F16913</span> mark — shipping{' '}
              <span className="ds-concept">native light code wells</span>, separating{' '}
              <span className="ds-chip border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] font-semibold text-[var(--ds-fn-text)]">
                ƒ Functional
              </span>{' '}
              and{' '}
              <span className="ds-chip border border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] font-semibold text-[var(--ds-cls-text)]">
                @ Class-Based
              </span>{' '}
              tracks, and replacing static walls with{' '}
              <span className="ds-quote">&ldquo;deterministic motion&rdquo;</span>.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href="#motion"
                className="ds-focus ds-btn-primary inline-flex min-h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold"
              >
                Try 3D Optical Flight
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={() => setTheme(isDark ? 'light' : 'dark')}
                className="ds-focus inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-[var(--ds-line-interactive)] bg-[var(--ds-card)] px-5 text-sm font-medium text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
              >
                {!mounted ? 'Switch Theme' : isDark ? 'Inspect Light Mode' : 'Inspect Dark Mode'}
              </button>
            </div>
          </div>
        </section>

        <section id="tokens" className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-link)]">
                01 · Monotonic OKLCH + P3 Tokens
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                True elevation ladder — zero mud, zero inversions
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Unified <code className="ds-api">h=58–66°</code> stone/carbon neutrals harmonize directly with{' '}
                <span className="ds-swatch-inline">#F16913</span> so ember never turns muddy brown.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 py-2">
              {HUE_STRIP.map((item) => (
                <span key={item.label} className="inline-flex items-center gap-1.5 pr-2 font-mono text-[11px] last:pr-0">
                  <span
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: item.color }}
                    aria-hidden="true"
                  />
                  <span className="text-[var(--ds-fg)]">{item.label}</span>
                  <span className="text-[var(--ds-fg-subtle)]">{item.h}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {SURFACES.map((surface, idx) => (
              <div
                key={surface.name}
                className="flex flex-col rounded-xl border border-[var(--ds-line)] p-4 transition-transform duration-200 hover:-translate-y-0.5"
                style={{
                  backgroundColor: `var(${surface.name})`,
                  boxShadow: surface.shadow,
                }}
              >
                <div className="mb-8 flex items-center justify-between">
                  <span className="rounded bg-[var(--ds-line-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--ds-fg-secondary)]">
                    L{idx + 1} · {surface.tick}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(`var(${surface.name})`, surface.name)}
                    aria-label={`Copy ${surface.name}`}
                    className="ds-focus inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-[var(--ds-fg-muted)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
                  >
                    {copiedKey === surface.name ? (
                      <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
                    ) : (
                      <Copy className="size-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <div className="mt-auto">
                  <code className="block font-mono text-xs font-semibold text-[var(--ds-fg)]">
                    {surface.name}
                  </code>
                  <p className="mt-1 min-h-[2rem] text-xs leading-snug text-[var(--ds-fg-muted)]">
                    {surface.role}
                  </p>
                  <p className="mt-1.5 font-mono text-[11px] text-[var(--ds-fg-subtle)]">
                    {isDark ? surface.dark : surface.light}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {SWATCHES.map((swatch) => (
              <button
                key={swatch.token}
                type="button"
                aria-label={`Copy ${swatch.label} token ${swatch.token}`}
                onClick={() => copyText(`var(${swatch.token})`, swatch.token)}
                className="ds-focus flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-3 text-left transition-colors hover:bg-[var(--ds-elevated)]"
                style={{ boxShadow: 'var(--ds-shadow-l2)' }}
              >
                <span
                  className="size-10 shrink-0 rounded-lg border border-[var(--ds-line-strong)]"
                  style={{
                    backgroundColor: `var(${swatch.token})`,
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.22)',
                  }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[var(--ds-fg)]">
                    {swatch.label}
                  </span>
                  <code className="block truncate font-mono text-[11px] text-[var(--ds-fg-muted)]">
                    {copiedKey === swatch.token ? 'Copied!' : swatch.token}
                  </code>
                  <span className="block truncate text-[11px] text-[var(--ds-fg-subtle)]">
                    {swatch.note}
                  </span>
                </span>
              </button>
            ))}
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5" style={{ boxShadow: 'var(--ds-shadow-l3)' }}>
              <p className="mb-3 font-mono text-xs font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                Typography · Geist + Geist Mono
              </p>
              <p className="text-3xl font-semibold tracking-[-0.025em] text-[var(--ds-fg)]">
                Explicit control, zero magic.
              </p>
              <p className="mt-3 max-w-[60ch] text-sm leading-[1.7] text-[var(--ds-fg-secondary)]">
                Highlight <span className="ds-concept">key concepts</span> on the baseline, mark{' '}
                <span className="ds-quote">&ldquo;quoted guarantees&rdquo;</span> cleanly, keep{' '}
                <code className="ds-api">ctx.json()</code> quiet, and press <kbd className="ds-kbd">⌘K</kbd> anywhere.
              </p>
            </div>
            <div className="flex flex-col justify-between rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5" style={{ boxShadow: 'var(--ds-shadow-l3)' }}>
              <p className="mb-3 font-mono text-xs font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                Disciplined Inline Code Grammar
              </p>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <code className="ds-chip border border-[var(--ds-info)]/25 bg-[var(--ds-info-wash)] font-semibold text-[var(--ds-info-text)]">GET</code>
                <code className="ds-chip border border-[var(--ds-ok)]/25 bg-[var(--ds-ok-wash)] font-semibold text-[var(--ds-ok-text)]">POST</code>
                <code className="ds-chip border border-[var(--ds-err)]/25 bg-[var(--ds-err-wash)] font-semibold text-[var(--ds-err-text)]">DELETE</code>
                <code className="ds-api">/users/:id</code>
                <code className="ds-chip border border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] font-medium text-[var(--ds-cls-text)]">@nextrush/class</code>
                <code className="ds-chip border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] font-medium text-[var(--ds-fn-text)]">nextrush</code>
                <code className="ds-chip border border-[var(--ds-err)]/25 bg-[var(--ds-err-wash)] font-semibold text-[var(--ds-err-text)]">404 NOT_FOUND</code>
                <code className="ds-chip border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] font-semibold text-[var(--ds-bun-text)]">Bun #1</code>
              </div>
              <p className="mt-4 text-xs text-[var(--ds-fg-subtle)]">
                Notice: neutral identifiers stay calm while color marks HTTP verbs, tracks, and runtime status only.
              </p>
            </div>
          </div>
        </section>

        <section id="motion" className="ds-section-seam bg-[var(--ds-sidebar)] py-14 sm:py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-8 max-w-2xl">
              <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-bun-text)]">
                02 · Deterministic Optical Motion
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Watch every packet fly, peel, and short-circuit live
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Hit <kbd className="ds-kbd">Space</kbd> to play, <kbd className="ds-kbd">←</kbd>{' '}
                <kbd className="ds-kbd">→</kbd> to step, or <kbd className="ds-kbd">R</kbd> to replay. Toggle{' '}
                <span className="ds-concept">Simulate 401</span> to see the bypass arc dodge Trie &amp; Handler.
              </p>
            </div>
            <MotionStage />
          </div>
        </section>

        <section id="simulations" className="ds-section-seam mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
          <div className="mb-8 max-w-2xl">
            <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-fn-text)]">
              03 · Visual-First Learning Lab (v6.0)
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Watch, step, poke &amp; predict — zero walls of text
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
              Built around Dual Coding &amp; Prediction-Error learning: every concept pairs a live animated visual with plain-English step captions, synced code lines, and an optional 5-second Predict check.
            </p>
          </div>
          <SimulationLab />
        </section>

        <section id="tracks" className="ds-section-seam bg-[var(--ds-sidebar)] py-14 sm:py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-8 max-w-2xl">
            <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-cls-text)]">
              04 · Separated Track Identity
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Two pure worlds — syntax-colored, zero clutter
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
              Humans and AI agents get separate static pages and separate{' '}
              <code className="ds-api">/llms-*.txt</code> bundles — never mixed snippets in one file.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <article
              className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-[var(--ds-card)]"
              style={{
                borderColor: 'var(--ds-fn-border)',
                boxShadow: 'var(--ds-shadow-l3)',
                backgroundImage:
                  'radial-gradient(ellipse 65% 45% at 100% 0%, var(--ds-glow-fn), transparent 70%)',
              }}
            >
              <div className="h-[3px] w-full" style={{ backgroundColor: 'var(--ds-fn)' }} aria-hidden="true" />
              <div className="flex flex-1 flex-col p-5 sm:p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--ds-fn-wash)',
                      borderColor: 'var(--ds-fn-border)',
                      color: 'var(--ds-fn-text)',
                    }}
                  >
                    ƒ Functional Track
                  </span>
                  <code className="font-mono text-xs text-[var(--ds-fg-subtle)]">/learn/functional/*</code>
                </div>
                <h3 className="text-xl font-semibold tracking-tight">Direct, explicit, zero DI</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                  Pure functions with <code className="ds-api">createApp</code>, <code className="ds-api">createRouter</code>, and{' '}
                  <code className="ds-api">(ctx, next)</code>. Paired with{' '}
                  <code className="ds-chip bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]">/llms-functional.txt</code>.
                </p>
                <div
                  className="mt-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
                  style={{ boxShadow: 'var(--ds-inner-well)' }}
                >
                  <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-1.5 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                    <span>src/routes/users.ts</span>
                    <button
                      type="button"
                      onClick={() => copyText(FUNCTIONAL_SNIPPET, 'fn-track')}
                      aria-label="Copy functional snippet"
                      className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded px-2 py-1 hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
                    >
                      {copiedKey === 'fn-track' ? <Check className="size-3 text-[var(--ds-ok-text)]" /> : <Copy className="size-3" />}
                      {copiedKey === 'fn-track' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <pre className="ds-thin-scroll overflow-x-auto p-4 font-mono text-xs leading-[1.72]">
                    <code>
                      <HighlightedBlock code={FUNCTIONAL_SNIPPET} />
                    </code>
                  </pre>
                </div>
              </div>
            </article>

            <article
              className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-[var(--ds-card)]"
              style={{
                borderColor: 'var(--ds-cls-border)',
                boxShadow: 'var(--ds-shadow-l3)',
                backgroundImage:
                  'radial-gradient(ellipse 65% 45% at 100% 0%, var(--ds-glow-cls), transparent 70%)',
              }}
            >
              <div className="h-[3px] w-full" style={{ backgroundColor: 'var(--ds-cls)' }} aria-hidden="true" />
              <div className="flex flex-1 flex-col p-5 sm:p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--ds-cls-wash)',
                      borderColor: 'var(--ds-cls-border)',
                      color: 'var(--ds-cls-text)',
                    }}
                  >
                    @ Class-Based Track
                  </span>
                  <code className="font-mono text-xs text-[var(--ds-fg-subtle)]">/learn/class/*</code>
                </div>
                <h3 className="text-xl font-semibold tracking-tight">Structured modules &amp; DI</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                  Pure <code className="ds-api">nextrush/class</code> controllers with{' '}
                  <code className="ds-api">static readonly inject</code> first. Paired with{' '}
                  <code className="ds-chip bg-[var(--ds-cls-wash)] text-[var(--ds-cls-text)]">/llms-class.txt</code>.
                </p>
                <div
                  className="mt-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
                  style={{ boxShadow: 'var(--ds-inner-well)' }}
                >
                  <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-1.5 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                    <span>src/users.controller.ts</span>
                    <button
                      type="button"
                      onClick={() => copyText(CLASS_SNIPPET, 'cls-track')}
                      aria-label="Copy class snippet"
                      className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded px-2 py-1 hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
                    >
                      {copiedKey === 'cls-track' ? <Check className="size-3 text-[var(--ds-ok-text)]" /> : <Copy className="size-3" />}
                      {copiedKey === 'cls-track' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <pre className="ds-thin-scroll overflow-x-auto p-4 font-mono text-xs leading-[1.72]">
                    <code>
                      <HighlightedBlock code={CLASS_SNIPPET} />
                    </code>
                  </pre>
                </div>
              </div>
            </article>
          </div>
          </div>
        </section>

        <section id="code" className="ds-section-seam mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
          <div className="max-w-6xl">
            <div className="mb-8 max-w-2xl">
              <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-link)]">
                05 · Multi-File Code Workbench &amp; Error Shield
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Zed-inspired editor, Twoslash type peeks &amp; 3D redaction
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Real syntax highlighting, diff gutters with screen-reader labels, zero fake macOS traffic dots, and an accessible 3D production redaction shield.
              </p>
            </div>

            <div className="mb-6">
              <CodeWorkbench />
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.32fr)_minmax(0,0.78fr)]">
              <div className="ds-bezel min-w-0">
                <div className="ds-bezel-inner overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-2">
                    <div
                      className="flex flex-wrap items-center gap-1"
                      role="tablist"
                      tabIndex={-1}
                      aria-label="Runtime entrypoint code"
                      onKeyDown={(e) => {
                        const idx = CODE_RUNTIMES.findIndex((r) => r.id === activeRuntimeTab);
                        if (e.key === 'ArrowRight') {
                          e.preventDefault();
                          setActiveRuntimeTab(CODE_RUNTIMES[(idx + 1) % CODE_RUNTIMES.length].id);
                          setActiveLegend(1);
                        } else if (e.key === 'ArrowLeft') {
                          e.preventDefault();
                          setActiveRuntimeTab(
                            CODE_RUNTIMES[(idx - 1 + CODE_RUNTIMES.length) % CODE_RUNTIMES.length].id,
                          );
                          setActiveLegend(1);
                        }
                      }}
                    >
                      {CODE_RUNTIMES.map((rt) => {
                        const active = rt.id === activeRuntimeTab;
                        return (
                          <button
                            key={rt.id}
                            id={`rt-tab-${rt.id}`}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-controls={`rt-panel-${rt.id}`}
                            tabIndex={active ? 0 : -1}
                            onClick={() => {
                              setActiveRuntimeTab(rt.id);
                              setActiveLegend(1);
                            }}
                            className="ds-focus min-h-8 cursor-pointer rounded-md px-2.5 font-mono text-xs font-medium transition-colors"
                            style={{
                              backgroundColor: active ? 'var(--ds-elevated)' : 'transparent',
                              color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                              boxShadow: active ? 'var(--ds-shadow-l2)' : 'none',
                            }}
                          >
                            {rt.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="hidden rounded bg-[var(--ds-page)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--ds-fg-muted)] sm:inline">
                        TS
                      </span>
                      <button
                        type="button"
                        onClick={() => setRunPulse((p) => p + 1)}
                        className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md bg-[var(--ds-bun-wash)] px-2.5 font-mono text-[11px] font-semibold text-[var(--ds-bun-text)] hover:brightness-105"
                      >
                        <Play className="size-3" aria-hidden="true" />
                        Run
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            selectedCode.lines.map((l) => l.text).join('\n'),
                            `code-${selectedCode.id}`,
                          )
                        }
                        aria-label="Copy runtime snippet"
                        className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
                      >
                        {copiedKey === `code-${selectedCode.id}` ? (
                          <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
                        ) : (
                          <Copy className="size-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div
                    id={`rt-panel-${selectedCode.id}`}
                    role="tabpanel"
                    aria-labelledby={`rt-tab-${selectedCode.id}`}
                    className="bg-[var(--ds-code)]"
                    style={{ boxShadow: 'var(--ds-inner-well)' }}
                  >
                    <div className="py-3 font-mono text-[12px] leading-7">
                      {selectedCode.lines.map((line) => {
                        const highlighted = line.tag > 0 && activeLegend === line.tag;
                        return (
                          <div
                            key={`${selectedCode.id}-${line.n}`}
                            onMouseEnter={() => line.tag > 0 && setActiveLegend(line.tag)}
                            className={`flex items-center gap-2 px-3 transition-colors ${highlighted ? 'ds-code-line-active' : ''}`}
                          >
                            <span className="w-4 shrink-0 select-none text-right text-[11px] tabular-nums text-[var(--ds-fg-subtle)]">
                              {line.n}
                            </span>
                            <code className="ds-thin-scroll min-w-0 flex-1 overflow-x-auto whitespace-pre">
                              <HighlightedLine text={line.text} />
                            </code>
                            {line.tag > 0 ? (
                              <button
                                type="button"
                                onClick={() => setActiveLegend(line.tag)}
                                aria-label={`Highlight explanation ${line.tag}`}
                                className="ds-focus inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full font-mono text-[10px] font-bold"
                                style={{
                                  backgroundColor: highlighted ? 'var(--ds-brand-solid)' : 'var(--ds-elevated)',
                                  color: highlighted ? 'var(--ds-on-brand)' : 'var(--ds-fg-muted)',
                                }}
                              >
                                {line.tag}
                              </button>
                            ) : (
                              <span className="size-6 shrink-0" aria-hidden="true" />
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div
                      key={`${selectedCode.id}-${runPulse}`}
                      className="ds-run-flash grid gap-3 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                      aria-live="polite"
                    >
                      <div className="min-w-0">
                        <div className="mb-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px]">
                          <span className="inline-flex items-center gap-1 rounded bg-[var(--ds-ok-wash)] px-1.5 py-0.5 font-semibold text-[var(--ds-ok-text)]">
                            <span className="size-1.5 rounded-full bg-[var(--ds-ok)]" aria-hidden="true" />
                            200 OK
                          </span>
                          <span className="tabular-nums text-[var(--ds-fg-muted)]">{selectedCode.latency}</span>
                          <span className="text-[var(--ds-fg-subtle)]">
                            GET /api/health · simulated{runPulse > 0 ? ` · run #${runPulse}` : ''}
                          </span>
                        </div>
                        <pre className="ds-thin-scroll overflow-x-auto rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] px-3 py-2 font-mono text-[11.5px] leading-relaxed">
                          <code>
                            <HighlightedBlock code={selectedCode.response} mode="json" />
                          </code>
                        </pre>
                      </div>
                    </div>
                  </div>

                  <ol className="space-y-1 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3.5 py-3 text-xs">
                    {selectedCode.legend.map((item, idx) => {
                      const num = idx + 1;
                      const active = activeLegend === num;
                      return (
                        <li key={item}>
                          <button
                            type="button"
                            onClick={() => setActiveLegend(num)}
                            className="ds-focus flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--ds-elevated)]"
                            style={{
                              color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                              backgroundColor: active ? 'var(--ds-page)' : 'transparent',
                            }}
                          >
                            <span
                              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold"
                              style={{
                                backgroundColor: active ? 'var(--ds-brand-solid)' : 'var(--ds-elevated)',
                                color: active ? 'var(--ds-on-brand)' : 'var(--ds-fg-muted)',
                              }}
                            >
                              {num}
                            </span>
                            <span>{item}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--ds-fg)]">
                    <Shield className="size-4 text-[var(--ds-err)]" aria-hidden="true" />
                    Error Shield · 3D Redaction
                  </span>
                  <button
                    type="button"
                    aria-pressed={errorMode === 'prod'}
                    onClick={toggleErrorMode}
                    className="ds-focus inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 text-xs font-semibold text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
                  >
                    {errorMode === 'dev' ? (
                      <>
                        <EyeOff className="size-3.5" aria-hidden="true" />
                        Flip to Prod
                      </>
                    ) : (
                      <>
                        <Eye className="size-3.5" aria-hidden="true" />
                        Flip to Dev
                      </>
                    )}
                  </button>
                </div>

                <span className="sr-only" aria-live="polite">
                  {errorMode === 'dev'
                    ? 'Showing development error envelope with full diagnostics.'
                    : 'Showing production redacted error envelope without internal hostnames or fix hints.'}
                </span>

                <div className="ds-flip-scene flex-1">
                  <div className="ds-flip-card h-full" data-flipped={errorMode === 'prod'}>
                    <div
                      aria-hidden={errorMode !== 'dev'}
                      inert={errorMode !== 'dev' ? true : undefined}
                      className="ds-flip-face relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
                      style={{ boxShadow: 'var(--ds-shadow-l3)' }}
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 top-0 h-[2px]"
                        style={{ backgroundColor: 'var(--ds-warn)' }}
                      />
                      <div>
                        <span className="rounded-md bg-[var(--ds-warn-wash)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-warn-text)]">
                          DEVELOPMENT · Full diagnostics
                        </span>
                        <div
                          className="ds-thin-scroll mt-4 overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-3.5 font-mono text-[11.5px] leading-relaxed"
                          style={{ boxShadow: 'var(--ds-inner-well)' }}
                        >
                          <div className="opacity-90"><HighlightedLine text="{" mode="json" /></div>
                          <div><HighlightedLine text='  "schema": "nextrush.error.v1",' mode="json" /></div>
                          <div><HighlightedLine text='  "code": "INTERNAL_ERROR",' mode="json" /></div>
                          <div><HighlightedLine text='  "status": 500,' mode="json" /></div>
                          <div className="-mx-2 rounded bg-[var(--ds-warn-wash)] px-2">
                            <HighlightedLine text='  "message": "ECONNREFUSED db:5432",' mode="json" />
                          </div>
                          <div className="-mx-2 rounded bg-[var(--ds-err-wash)] px-2">
                            <HighlightedLine text='  "fix": "Check DATABASE_URL pool",' mode="json" />
                          </div>
                          <div><HighlightedLine text='  "traceId": "tr_8f1c0e"' mode="json" /></div>
                          <div><HighlightedLine text="}" mode="json" /></div>
                        </div>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-1.5 font-mono text-[10px]">
                        <span className="rounded bg-[var(--ds-warn-wash)] px-2 py-0.5 text-[var(--ds-warn-text)]">message: will redact</span>
                        <span className="rounded bg-[var(--ds-err-wash)] px-2 py-0.5 text-[var(--ds-err-text)]">fix: stripped in prod</span>
                      </div>
                    </div>

                    <div
                      aria-hidden={errorMode !== 'prod'}
                      inert={errorMode !== 'prod' ? true : undefined}
                      className="ds-flip-face ds-flip-back relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
                      style={{ boxShadow: 'var(--ds-shadow-l3)' }}
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 top-0 h-[2px]"
                        style={{ backgroundColor: 'var(--ds-ok)' }}
                      />
                      {shutterKey > 0 ? (
                        <span
                          key={shutterKey}
                          aria-hidden="true"
                          className="ds-shutter-sweep pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-[var(--ds-ok)]"
                        />
                      ) : null}
                      <div>
                        <span className="rounded-md bg-[var(--ds-ok-wash)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-ok-text)]">
                          PRODUCTION · Redacted &amp; safe
                        </span>
                        <div
                          className="ds-thin-scroll mt-4 overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-3.5 font-mono text-[11.5px] leading-relaxed"
                          style={{ boxShadow: 'var(--ds-inner-well)' }}
                        >
                          <div><HighlightedLine text="{" mode="json" /></div>
                          <div><HighlightedLine text='  "schema": "nextrush.error.v1",' mode="json" /></div>
                          <div><HighlightedLine text='  "code": "INTERNAL_ERROR",' mode="json" /></div>
                          <div><HighlightedLine text='  "status": 500,' mode="json" /></div>
                          <div className="-mx-2 flex items-center justify-between gap-2 rounded bg-[var(--ds-ok-wash)] px-2">
                            <span className="whitespace-pre">
                              <HighlightedLine text='  "message": "Internal error",' mode="json" />
                            </span>
                            <span className="shrink-0 font-mono text-[9px] font-bold uppercase text-[var(--ds-ok-text)]">
                              Redacted
                            </span>
                          </div>
                          <div><HighlightedLine text='  "traceId": "tr_8f1c0e"' mode="json" /></div>
                          <div><HighlightedLine text="}" mode="json" /></div>
                        </div>
                        <p className="mt-2 rounded-md border border-dashed border-[var(--ds-line)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
                          Key omitted in production: <code className="text-[var(--ds-fg)]">fix</code> (valid JSON payload above)
                        </p>
                      </div>
                      <p className="mt-4 text-xs text-[var(--ds-ok-text)]">
                        Internal hostnames, secrets, and stack traces never leak to clients.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="components" className="ds-section-seam bg-[var(--ds-sidebar)] py-14 sm:py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-8 max-w-2xl">
              <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-bun-text)]">
                06 · Chips, Type Scale &amp; Docs Primitives
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Every reusable token, badge, callout &amp; state in one place
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Runtime chips with caveats, Bun-first install pill, 12-role fluid typography specimen, 5 semantic callouts, AX action bar, borderless comparison matrix, disclosures, and feedback states.
              </p>
            </div>
            <ComponentLibrary />
          </div>
        </section>

        <section id="architecture" className="ds-section-seam mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
          <div className="mb-8 max-w-2xl">
            <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-link)]">
              07 · Calm 5-Section IA, Tactile CLI &amp; Framework Slots
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Built so humans read effortlessly &amp; AI agents never guess
            </h2>
          </div>

          <div className="grid gap-6 lg:grid-cols-[270px_minmax(0,1fr)]">
            <aside
              className="min-w-0 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-sidebar)] p-4 lg:sticky lg:top-20 lg:self-start"
              style={{ boxShadow: 'var(--ds-shadow-l2)' }}
            >
              <p className="mb-3 px-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                Future Sidebar (No migrate/)
              </p>
              <ul className="space-y-1">
                {SIDEBAR_SECTIONS.map((sec, idx) => {
                  const Icon = sec.icon;
                  return (
                    <li
                      key={sec.label}
                      className="relative flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm"
                      style={{
                        backgroundColor: idx === 0 ? 'var(--ds-card)' : 'transparent',
                        fontWeight: idx === 0 ? 600 : 500,
                        boxShadow: idx === 0 ? 'var(--ds-shadow-l2)' : 'none',
                      }}
                    >
                      {idx === 0 ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-1.5 left-0 w-[2.5px] rounded-full bg-[var(--ds-bun)]"
                        />
                      ) : null}
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="size-4 shrink-0" style={{ color: sec.tint }} aria-hidden="true" />
                        <span className="truncate text-[var(--ds-fg)]">{sec.label}</span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--ds-fg-subtle)]">
                        {sec.count}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-4 border-t border-[var(--ds-line)] pt-3">
                <div className="flex items-center justify-between rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-2.5 py-2 font-mono text-xs text-[var(--ds-fg-muted)]">
                  <span>Primary runtime</span>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ds-bun-text)]">
                    <span className="size-1.5 rounded-full bg-[var(--ds-bun)]" aria-hidden="true" />
                    Bun
                  </span>
                </div>
              </div>
            </aside>

            <div className="flex min-w-0 flex-col gap-6">
              <div className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5" style={{ boxShadow: 'var(--ds-shadow-l3)' }}>
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-base font-semibold">Getting Started (7 Crisp Pages)</h3>
                  <span className="font-mono text-[11px] text-[var(--ds-fg-subtle)]">1+6 Bento (Zero Orphan)</span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {GETTING_STARTED_PAGES.map((page) => (
                    <div
                      key={page.n}
                      className={`flex items-start gap-3 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3.5 transition-colors hover:border-[var(--ds-line-strong)] ${page.wide ? 'sm:col-span-2' : ''}`}
                    >
                      <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ds-link)]">
                        {page.n}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--ds-fg)]">{page.title}</div>
                        <p className="mt-0.5 text-xs leading-relaxed text-[var(--ds-fg-muted)]">{page.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <TerminalPreview />

              <div className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5" style={{ boxShadow: 'var(--ds-shadow-l3)' }}>
                <h3 className="mb-3 text-base font-semibold">Future-Proof Framework Integrations</h3>
                <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                  {FRAMEWORKS.map((fw) => (
                    <div
                      key={fw.name}
                      className="rounded-xl border p-3"
                      style={{
                        borderColor: fw.active ? 'var(--ds-bun-border)' : 'var(--ds-line)',
                        borderStyle: fw.active ? 'solid' : 'dashed',
                        backgroundColor: fw.active ? 'var(--ds-bun-wash)' : 'var(--ds-page)',
                      }}
                    >
                      <div className="text-sm font-semibold text-[var(--ds-fg)]">{fw.name}</div>
                      <div
                        className="mt-0.5 font-mono text-[11px] font-medium"
                        style={{ color: fw.active ? 'var(--ds-bun-text)' : 'var(--ds-fg-muted)' }}
                      >
                        {fw.status}
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--ds-fg-muted)]">{fw.note}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-[var(--ds-fg-muted)] sm:px-6">
          <span>
            NextRush Design System v6.0 · Visual Learning Engine preview at{' '}
            <code className="ds-api">/design-system</code> (zero existing pages modified)
          </span>
          <Link href="/" className="ds-focus font-medium text-[var(--ds-link)] hover:underline">
            Return to current Home →
          </Link>
        </div>
      </footer>
    </div>
  );
}

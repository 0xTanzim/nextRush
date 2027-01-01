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
  Layers,
  LifeBuoy,
  Moon,
  Sun,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { Mistake, MistakeList } from '@/components/mdx/tutorial';
import {
  type AnatomyCallout,
  AnatomyCanvas,
  CheckItem,
  CheckListCard,
  ClassPipelineVisualizer,
  CodeWorkbench,
  ContractStrip,
  CopyCheckButton,
  DecisionCard,
  DecisionCards,
  ErrorShieldVisualizer,
  Grid12,
  HighlightedBlock,
  HighlightedLine,
  MotionStage,
  PatternCompare,
  ProjectExplorer,
  ProseSpecimen,
  ScrollReveal,
  SearchPreview,
  SegmentedTabs,
  StepTraceLab,
  TerminalPreview,
  TerminalRun,
  TradeoffCard,
  TradeoffGrid,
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
  { name: '--ds-code', light: 'oklch(0.950 0.004 62)', dark: 'oklch(0.130 0.004 62)', tick: 'Well', role: 'Recessed code and CLI cavity', shadow: 'var(--ds-inner-well)' },
  { name: '--ds-sidebar', light: 'oklch(0.964 0.004 64)', dark: 'oklch(0.188 0.005 62)', tick: '+2px', role: '4-tab navigation rail', shadow: 'var(--ds-shadow-l2)' },
  { name: '--ds-page', light: 'oklch(0.986 0.003 66)', dark: 'oklch(0.156 0.004 62)', tick: 'Base', role: 'Warm stone or carbon canvas', shadow: 'none' },
  { name: '--ds-card', light: 'oklch(1 0 0)', dark: 'oklch(0.218 0.005 62)', tick: '+6px', role: 'Primary reading plane', shadow: 'var(--ds-shadow-l3)' },
  { name: '--ds-elevated', light: 'oklch(0.996 0.002 66)', dark: 'oklch(0.260 0.006 62)', tick: '+16px', role: 'Active tab and lifted popover', shadow: 'var(--ds-shadow-l4)' },
] as const;

const SWATCHES = [
  { token: '--ds-brand-oklch', label: 'Brand Logo', note: 'Canonical h=45 deg' },
  { token: '--ds-brand-solid', label: 'Primary CTA', note: 'High-contrast fill' },
  { token: '--ds-fn', label: 'ƒ Functional', note: 'Signal Ember (h=46 deg)' },
  { token: '--ds-cls', label: '@ Class-Based', note: 'Editorial Iris (h=286 deg)' },
  { token: '--ds-bun', label: '#1 Bun Priority', note: 'Jade-Teal (h=176 deg)' },
  { token: '--ds-ok', label: 'Success 2xx', note: 'Clear Green (h=146 deg)' },
  { token: '--ds-warn', label: 'Warning', note: 'Ochre Gold (h=74 deg)' },
  { token: '--ds-err', label: 'Error / 401', note: 'Vermilion (h=22 deg)' },
] as const;

const BORDER_FOCUS_TOKENS = [
  { token: '--ds-line-subtle', label: 'Hairline divider', note: 'Row and header separators' },
  { token: '--ds-line', label: 'Default border', note: 'Card, panel, and input frames' },
  { token: '--ds-line-strong', label: 'Interactive border', note: 'Hover and selected states' },
  { token: '--ds-focus', label: 'Focus outline', note: '2px keyboard focus ring' },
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

const TERMINAL_TOKENS = [
  { token: '--ds-term-bg', role: 'Obsidian shell' },
  { token: '--ds-term-bar', role: 'Chrome bar' },
  { token: '--ds-term-well', role: 'JSON output well' },
  { token: '--ds-term-line', role: 'Hairline border' },
  { token: '--ds-term-fg', role: 'Primary output' },
  { token: '--ds-term-muted', role: 'Labels / notes' },
  { token: '--ds-term-prompt', role: 'Prompt glyph ($)' },
  { token: '--ds-term-cmd', role: 'Command verb' },
  { token: '--ds-term-flag', role: 'Flags (-i, -H)' },
  { token: '--ds-term-url', role: 'Target URL' },
  { token: '--ds-term-method', role: 'HTTP method' },
  { token: '--ds-term-ok', role: '2xx status' },
  { token: '--ds-term-err', role: '4xx / 5xx status' },
  { token: '--ds-term-warn', role: '3xx / warning' },
  { token: '--ds-term-key', role: 'JSON key' },
  { token: '--ds-term-str', role: 'JSON string' },
  { token: '--ds-term-num', role: 'JSON number' },
  { token: '--ds-term-kw', role: 'true / false / null' },
] as const;

const FUNCTIONAL_SNIPPET = `import { createApp, createRouter } from 'nextrush';

const app = createApp();
const users = createRouter();

users.get('/:id<int>', (ctx) => {
  ctx.json({ id: ctx.params.id });
});

app.route('/users', users);`;

const CLASS_SNIPPET = `import { Controller, Get, Param } from 'nextrush/class';

@Controller('/users')
export class UsersController {
  @Get('/:id<int>')
  findOne(@Param('id') id: string) {
    return { id };
  }
}`;

const ANATOMY_LINES = [
  "import { createApp } from 'nextrush';",
  "import { toFetchHandler } from 'nextrush/fetch';",
  '',
  'const app = createApp({ maxBodySize: 512_000 });',
  "app.get('/api/users/:id<int>', (ctx) => {",
  "  const reqId = ctx.get('x-request-id') ?? 'anon';",
  '  ctx.json({ id: Number(ctx.params.id), reqId }, 200);',
  '});',
  'export default { port: 3000, fetch: toFetchHandler(app) };',
] as const;

const ANATOMY_CALLOUTS: readonly AnatomyCallout[] = [
  {
    id: 'an-1',
    pin: 1,
    line: 4,
    title: 'Bounded body limit at app creation',
    badge: 'Security',
    detail: 'Caps payload reads inside readStreamBounded() before route handlers execute.',
  },
  {
    id: 'an-2',
    pin: 2,
    line: 5,
    title: 'Typed integer route gate',
    badge: 'Router',
    detail: 'Non-digit segments reject with HTTP 404 inside the Segment Trie.',
  },
  {
    id: 'an-3',
    pin: 3,
    line: 6,
    title: 'Case-insensitive header accessor',
    badge: 'Context',
    detail: 'Reads request headers via ctx.get(name) instead of raw plain-object lookups.',
  },
  {
    id: 'an-4',
    pin: 4,
    line: 7,
    title: 'Explicit status and JSON write',
    badge: 'Handler',
    detail: 'Sets status and Content-Type deterministically without hidden mutation.',
  },
  {
    id: 'an-5',
    pin: 5,
    line: 9,
    title: 'Native Bun fetch export',
    badge: 'Bun #1',
    detail: 'Exports standard Web fetch handler with zero adapter wrapper on Bun.',
  },
];

const FRAMEWORKS = [
  { name: 'Next.js', status: 'Ready', note: 'App Router route.ts adapter', active: true },
  { name: 'Remix / RR7', status: 'Slot ready', note: 'Drop-in loader and action guide', active: false },
  { name: 'Astro', status: 'Slot ready', note: 'API endpoint integration slot', active: false },
  { name: 'SvelteKit', status: 'Slot ready', note: '+server.ts Web Request bridge', active: false },
  { name: 'TanStack Start', status: 'Slot ready', note: 'Server route handler slot', active: false },
] as const;

const SECTION_PAGES: Record<
  'getting-started' | 'functional' | 'class' | 'examples' | 'reference',
  readonly { readonly n: string; readonly title: string; readonly desc: string; readonly wide: boolean }[]
> = {
  'getting-started': [
    { n: '01', title: 'Overview', desc: 'Request flight, track separation, runtime priority, and AX contract map.', wide: true },
    { n: '02', title: 'Installation', desc: 'Bun-first install with pnpm, npm, and yarn right beside it.', wide: false },
    { n: '03', title: 'Quick Start', desc: 'Working API and nextrush.error.v1 check in three steps.', wide: false },
    { n: '04', title: 'Runtimes', desc: 'Exact boot entrypoint and capability limits for Bun, Node, Edge, Lambda, Deno.', wide: false },
    { n: '05', title: 'Frameworks', desc: 'Next.js App Router today, plus slots for Remix, Astro, and SvelteKit.', wide: false },
    { n: '06', title: 'CLI Showcase', desc: 'Human --plain output paired with deterministic Agent JSON schemas.', wide: false },
    { n: '07', title: 'Compare', desc: 'Capability matrix and reproducible benchmark results from this repo.', wide: false },
  ],
  functional: [
    { n: '01', title: 'App and context', desc: 'createApp(), ctx.get(), bounded ctx.readBody(), and explicit ctx.json() writes.', wide: true },
    { n: '02', title: 'Segment Trie routing', desc: 'Static > :param<int> > * priority with zero regex backtracking.', wide: false },
    { n: '03', title: 'Middleware onion', desc: 'Explicit (ctx, next) inbound/outbound flow and 401 short-circuits.', wide: false },
    { n: '04', title: 'Validation gate', desc: 'Standard Schema validation with 422 field pointers before handlers.', wide: false },
    { n: '05', title: 'Error envelopes', desc: 'Unified nextrush.error.v1 dev hints and automatic prod redaction.', wide: false },
    { n: '06', title: 'SSE and streaming', desc: 'Chunked ctx.sse() with AbortSignal cleanup and Last-Event-ID.', wide: false },
  ],
  class: [
    { n: '01', title: 'Controllers and routing', desc: 'Pure nextrush/class decorators with @Controller, @Get, and @Param.', wide: true },
    { n: '02', title: 'Static inject DI', desc: 'Zero reflect-metadata dependency injection via static readonly inject.', wide: false },
    { n: '03', title: 'DI lifetimes', desc: 'Singleton, Request, and Transient scopes with automatic onRequestEnd().', wide: false },
    { n: '04', title: 'Guards and 403 detours', desc: '@UseGuard execution order before interceptors and handlers.', wide: false },
    { n: '05', title: 'Interceptors and filters', desc: 'Wrap handler return values and catch throws with @UseFilter.', wide: false },
    { n: '06', title: 'Testing modules', desc: 'createTestModule() overrides for fast isolated unit and integration runs.', wide: false },
  ],
  examples: [
    { n: '01', title: 'REST CRUD (Functional)', desc: 'Pure Functional users and tasks API running on Bun and Node >= 24.', wide: true },
    { n: '02', title: 'Auth + RBAC (Functional)', desc: 'JWT middleware, refresh rotation, and 401/403 envelope tests.', wide: false },
    { n: '03', title: 'AI SSE chat (Functional)', desc: 'Token streaming with client disconnect cleanup via AbortSignal.', wide: false },
    { n: '04', title: 'REST CRUD (Class-Based)', desc: 'Pure nextrush/class controllers, injectable services, and guards.', wide: false },
    { n: '05', title: 'Edge Workers API', desc: 'Zero node:* L1 bundle deployed to Cloudflare Workers.', wide: false },
  ],
  reference: [
    { n: '01', title: 'createApp() API table', desc: 'Every option, type, default, and runtime boundary behavior.', wide: true },
    { n: '02', title: 'Context and Router API', desc: 'Exact signatures for ctx, createRouter, and subpath exports.', wide: false },
    { n: '03', title: 'CLI JSON schemas', desc: 'nextrush.dev.v1, routes.v1, diff.v1, and exit code contracts.', wide: false },
    { n: '04', title: 'NR_* error registry', desc: 'Searchable HTTP status, machine code, and one-shot fix table.', wide: false },
  ],
};

const SIDEBAR_SECTIONS = [
  {
    id: 'getting-started',
    icon: Compass,
    label: 'Getting Started',
    count: '7',
    tint: 'var(--ds-bun-text)',
    summary: 'Overview, Bun-first installation, 3-step quickstart, runtimes, frameworks, CLI, and compare.',
  },
  {
    id: 'functional',
    icon: BookOpen,
    label: 'Learn · ƒ Functional',
    count: '6',
    tint: 'var(--ds-fn-text)',
    summary: 'Track-pure guides covering createApp, Segment Trie routing, middleware, validation, errors, and SSE.',
  },
  {
    id: 'class',
    icon: Layers,
    label: 'Learn · @ Class-Based',
    count: '8',
    tint: 'var(--ds-cls-text)',
    summary: 'Track-pure nextrush/class controllers, static inject DI, guards, interceptors, filters, and testing.',
  },
  {
    id: 'examples',
    icon: Code2,
    label: 'Examples (Pure Tracks)',
    count: '16',
    tint: 'var(--ds-info-text)',
    summary: 'End-to-end runnable services separated cleanly by Functional and Class-Based tracks.',
  },
  {
    id: 'reference',
    icon: Boxes,
    label: 'Reference & Errors',
    count: '41',
    tint: 'var(--ds-fg-muted)',
    summary: 'Generated API signature tables, CLI schemas, and every NR_* error code with exact fixes.',
  },
] as const;

const TUTORIAL_PREVIEW_CHAPTERS = [
  {
    id: 'hello',
    num: '01',
    title: 'Hello NextRush',
    summary: 'Create an app, mount a router, and return your first typed JSON response.',
    duration: '4 min',
    track: 'ƒ Functional',
    status: 'Completed',
    checks: '2 / 2 checks',
  },
  {
    id: 'routing',
    num: '02',
    title: 'Routing & typed params',
    summary: 'Validate :id<int> in the Segment Trie and inspect 404 explain reports.',
    duration: '6 min',
    track: 'ƒ Functional',
    status: 'In progress',
    checks: '1 / 3 checks',
  },
  {
    id: 'onion',
    num: '03',
    title: 'Middleware onion flow',
    summary: 'Trace enter, handler, unwind, and 401 short-circuit order live in the browser.',
    duration: '7 min',
    track: '@ Dual-track',
    status: 'Up next',
    checks: '0 / 3 checks',
  },
] as const;

export function DesignSystemPreview() {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useIsMounted();
  const isDark = mounted && resolvedTheme === 'dark';

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeIaId, setActiveIaId] = useState<(typeof SIDEBAR_SECTIONS)[number]['id']>('getting-started');
  const [activeChapterId, setActiveChapterId] = useState<(typeof TUTORIAL_PREVIEW_CHAPTERS)[number]['id']>('routing');
  const [microTab, setMicroTab] = useState<'response' | 'trace' | 'error' | 'explain'>('trace');
  const [checkpointPassKey, setCheckpointPassKey] = useState(0);

  const activeChapter =
    TUTORIAL_PREVIEW_CHAPTERS.find((c) => c.id === activeChapterId) ?? TUTORIAL_PREVIEW_CHAPTERS[0];

  const activeIa = SIDEBAR_SECTIONS.find((s) => s.id === activeIaId) ?? SIDEBAR_SECTIONS[0];

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1500);
    } catch {
      setCopiedKey(null);
    }
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--ds-page)] text-[var(--ds-fg)]">
      <div className="ds-scroll-progress" aria-hidden="true" />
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
              Design System v7.1
            </span>
          </div>

          <nav aria-label="Preview sections" className="hidden items-center gap-1 lg:flex">
            {[
              ['#tokens', 'Tokens'],
              ['#layout-motion', 'Grid & Motion'],
              ['#motion', 'Pipeline'],
              ['#simulations', 'Visualizers'],
              ['#tracks', 'Tracks'],
              ['#code', 'Workbench'],
              ['#components', 'Primitives'],
              ['#architecture', 'IA & Search'],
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
              Docs
            </Link>
          </div>
        </div>
      </header>

      <main className="relative">
        <section className="relative border-b border-[var(--ds-line-subtle)] bg-[var(--ds-page)]">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-3 py-1 font-mono text-xs font-medium text-[var(--ds-bun-text)]">
                <span className="size-1.5 rounded-full bg-[var(--ds-bun)]" aria-hidden="true" />
                Bun -&gt; Node &gt;= 24 -&gt; Edge -&gt; Lambda -&gt; Deno
              </span>
              <span className="rounded-full border border-[var(--ds-line)] bg-[var(--ds-card)] px-3 py-1 font-mono text-xs text-[var(--ds-fg-muted)]">
                v7.1 specification · 8 sections
              </span>
            </div>

            <h1 className="max-w-3xl text-3xl font-semibold tracking-[-0.03em] text-[var(--ds-fg)] sm:text-5xl lg:leading-[1.08]">
              NextRush docs design system v7.1
            </h1>

            <p className="mt-4 max-w-[64ch] text-sm leading-relaxed text-[var(--ds-fg-secondary)] sm:text-base">
              Token ladder, deterministic runtime visualizers, pipeline steppers, strict OKLCH
              Mermaid framing, and track-pure code primitives built for low cognitive load and
              machine-readable AX extraction.
            </p>

            <dl className="mt-7 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] px-3.5 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  Cognitive budget
                </dt>
                <dd className="mt-1 font-mono text-xs font-semibold text-[var(--ds-fg)]">
                  &lt;= 3 bordered groups / viewport
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] px-3.5 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  Runtime priority
                </dt>
                <dd className="mt-1 font-mono text-xs font-semibold text-[var(--ds-bun-text)]">
                  Bun, Node, Edge, Lambda, Deno
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] px-3.5 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  Track isolation
                </dt>
                <dd className="mt-1 font-mono text-xs font-semibold text-[var(--ds-fg)]">
                  ƒ Functional | @ Class-Based
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] px-3.5 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  Color &amp; accessibility
                </dt>
                <dd className="mt-1 font-mono text-xs font-semibold text-[var(--ds-ok-text)]">
                  OKLCH + P3 · WCAG 2.2 AA
                </dd>
              </div>
            </dl>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <a
                href="#simulations"
                className="ds-focus ds-btn-primary inline-flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold"
              >
                Inspect Segment Trie &amp; Visualizers
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={() => setTheme(isDark ? 'light' : 'dark')}
                className="ds-focus inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-[var(--ds-line-interactive)] bg-[var(--ds-card)] px-4 text-sm font-medium text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
              >
                {!mounted ? 'Switch Theme' : isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              </button>
            </div>
          </div>
        </section>

        <section id="tokens" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-14">
          <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-link)]">
                01 · Color, elevation, border, and focus tokens
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Monotonic OKLCH surface ladder and semantic hues
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Warm stone and carbon neutrals at <code className="ds-api">h=62..66 deg</code>{' '}
                keep surfaces consistent in light and dark modes with zero raw hex in components.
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
                className="flex flex-col rounded-xl border border-[var(--ds-line)] p-4"
                style={{
                  backgroundColor: `var(${surface.name})`,
                  boxShadow: surface.shadow,
                }}
              >
                <div className="mb-6 flex items-center justify-between">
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

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
                  className="size-9 shrink-0 rounded-lg border border-[var(--ds-line-strong)]"
                  style={{ backgroundColor: `var(${swatch.token})` }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[var(--ds-fg)]">
                    {swatch.label}
                  </span>
                  <code className="block truncate font-mono text-[11px] text-[var(--ds-fg-muted)]">
                    {copiedKey === swatch.token ? 'Copied' : swatch.token}
                  </code>
                  <span className="block truncate text-[11px] text-[var(--ds-fg-subtle)]">
                    {swatch.note}
                  </span>
                </span>
              </button>
            ))}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {BORDER_FOCUS_TOKENS.map((item) => (
              <div
                key={item.token}
                className="flex items-center gap-3 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] p-3"
              >
                <span
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--ds-page)]"
                  style={{
                    border:
                      item.token === '--ds-focus'
                        ? '2px solid var(--ds-focus)'
                        : `2px solid var(${item.token})`,
                  }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[var(--ds-fg)]">
                    {item.label}
                  </div>
                  <code className="block truncate font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
                    {item.token}
                  </code>
                  <div className="truncate text-[10.5px] text-[var(--ds-fg-subtle)]">
                    {item.note}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div
            className="mt-4 rounded-2xl border p-5"
            style={{
              backgroundColor: 'var(--ds-term-bg)',
              borderColor: 'var(--ds-term-line)',
            }}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--ds-term-fg)' }}>
                  TerminalRun obsidian tokens (--ds-term-*) &amp; pastel surface utilities
                </h3>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--ds-term-muted)' }}>
                  18 dedicated OKLCH tokens power authentic dark CLI frames in both light and dark modes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px]">
                <code
                  className="rounded-md border px-2 py-1"
                  style={{
                    backgroundColor: 'var(--ds-term-well)',
                    borderColor: 'var(--ds-term-line)',
                    color: 'var(--ds-term-key)',
                  }}
                >
                  .ds-pastel-card
                </code>
                <code
                  className="rounded-md border px-2 py-1"
                  style={{
                    backgroundColor: 'var(--ds-term-well)',
                    borderColor: 'var(--ds-term-line)',
                    color: 'var(--ds-term-str)',
                  }}
                >
                  .ds-pastel-card-lift
                </code>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {TERMINAL_TOKENS.map((item) => (
                <button
                  key={item.token}
                  type="button"
                  onClick={() => copyText(`var(${item.token})`, item.token)}
                  aria-label={`Copy ${item.token}`}
                  className="ds-focus flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors"
                  style={{
                    backgroundColor: 'var(--ds-term-well)',
                    borderColor: 'var(--ds-term-line)',
                  }}
                >
                  <span
                    className="size-4 shrink-0 rounded border"
                    style={{
                      backgroundColor: `var(${item.token})`,
                      borderColor: 'var(--ds-term-line)',
                    }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <code
                      className="block truncate font-mono text-[10px] font-medium"
                      style={{ color: 'var(--ds-term-fg)' }}
                    >
                      {copiedKey === item.token ? 'Copied' : item.token.replace('--ds-term-', '')}
                    </code>
                    <span
                      className="block truncate text-[10px]"
                      style={{ color: 'var(--ds-term-muted)' }}
                    >
                      {item.role}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section id="layout-motion" className="ds-section-seam bg-[var(--ds-page)] py-12 sm:py-14">
          <div className="mx-auto max-w-[var(--ds-grid-max)] space-y-10 px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-fn-text)]">
                01b · v7.1 Tutorial hub layout, typography &amp; motion
              </p>
              <h2 className="ds-type-h2 font-semibold text-[var(--ds-fg)]">
                Responsive 12-column tutorial grid &amp; interactive trace
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                The <code className="ds-api">/tutorial</code> hub adapts cleanly across mobile (4 cols),
                tablet (8 cols), and desktop (12 cols). Clicking a chapter below previews the real
                hierarchy that connects into the <code className="ds-api">/tutorial/[slug]</code> workspace.
              </p>
            </div>

            <Grid12 flush>
              <div className="ds-col-hero flex flex-col justify-between rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-6" style={{ boxShadow: 'var(--ds-shadow-l3)' }}>
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="ds-tabular font-mono font-semibold text-[var(--ds-fn-text)]">
                      Chapter {activeChapter.num}
                    </span>
                    <span className="text-[var(--ds-fg-subtle)]">·</span>
                    <span className="font-mono text-[var(--ds-fg-muted)]">{activeChapter.duration}</span>
                    <span className="rounded-full border border-[var(--ds-line)] bg-[var(--ds-page)] px-2 py-0.5 font-mono text-[11px] text-[var(--ds-fg-secondary)]">
                      {activeChapter.track}
                    </span>
                  </div>
                  <h3 className="mt-3 ds-type-h2 font-semibold text-[var(--ds-fg)]">
                    {activeChapter.title}
                  </h3>
                  <p className="mt-2 max-w-[54ch] text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                    {activeChapter.summary}
                  </p>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ds-line-subtle)] pt-4">
                  <span className="ds-tabular font-mono text-xs text-[var(--ds-fg-muted)]">
                    {activeChapter.checks}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ds-brand-solid)] px-3.5 py-2 text-xs font-semibold text-[var(--ds-on-brand)]">
                    Continue lesson
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </span>
                </div>
              </div>

              <div className="ds-col-aside flex flex-col justify-between rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-sidebar)] p-6">
                <div>
                  <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ds-fg-muted)]">
                    Course progress
                  </p>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="ds-tabular text-3xl font-semibold tracking-tight text-[var(--ds-fg)]">
                      3 / 8
                    </span>
                    <span className="text-xs text-[var(--ds-fg-muted)]">checkpoints passed</span>
                  </div>
                  <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[var(--ds-code)]">
                    <div
                      className="h-full rounded-full bg-[var(--ds-brand-solid)] transition-all duration-300"
                      style={{ width: activeChapter.id === 'hello' ? '100%' : activeChapter.id === 'routing' ? '38%' : '12%' }}
                    />
                  </div>
                </div>
                <p className="mt-5 text-xs leading-relaxed text-[var(--ds-fg-muted)]">
                  Runs real NextRush L1 inside an isolated Web Worker with zero server setup.
                </p>
              </div>

              {TUTORIAL_PREVIEW_CHAPTERS.map((chapter, index) => {
                const selected = chapter.id === activeChapterId;
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    onClick={() => setActiveChapterId(chapter.id)}
                    aria-pressed={selected}
                    className={`ds-col-third ds-focus ds-btn-press flex cursor-pointer flex-col rounded-xl border p-4 text-left transition-colors ${
                      selected
                        ? 'border-[var(--ds-fn)] bg-[var(--ds-fn-wash)]'
                        : 'border-[var(--ds-line)] bg-[var(--ds-card)] hover:border-[var(--ds-line-strong)]'
                    }`}
                    style={{ '--step-index': index } as React.CSSProperties}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="ds-tabular font-mono text-xs font-semibold text-[var(--ds-fn-text)]">
                        {chapter.num}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
                        {chapter.status}
                      </span>
                    </div>
                    <div className="mt-2 text-sm font-semibold text-[var(--ds-fg)]">{chapter.title}</div>
                    <p className="mt-1 flex-1 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                      {chapter.summary}
                    </p>
                    <div className="mt-3 ds-tabular font-mono text-[11px] text-[var(--ds-fg-subtle)]">
                      {chapter.duration} · {chapter.checks}
                    </div>
                  </button>
                );
              })}
            </Grid12>

            <StepTraceLab />

            <div className="overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] px-5 py-3">
                <h3 className="text-sm font-semibold text-[var(--ds-fg)]">Fluid type scale</h3>
                <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">clamp() · tabular-nums</span>
              </div>
              <div className="divide-y divide-[var(--ds-line-subtle)]">
                {[
                  { token: '--ds-text-display', spec: 'clamp(2.35rem, 5vw, 3.75rem)', cls: 'ds-type-display font-semibold', sample: 'Build explicit APIs' },
                  { token: '--ds-text-h1', spec: 'clamp(1.95rem, 3.4vw, 2.65rem)', cls: 'ds-type-h1 font-semibold', sample: 'Middleware Onion Model' },
                  { token: '--ds-text-h2', spec: 'clamp(1.45rem, 2.4vw, 1.9rem)', cls: 'ds-type-h2 font-semibold', sample: 'Step-by-step execution trace' },
                  { token: '--ds-text-h3', spec: '19px', cls: 'ds-type-h3 font-semibold', sample: 'Checkpoint assertions' },
                  { token: '--ds-text-ui', spec: '14px', cls: 'ds-type-ui text-[var(--ds-fg-secondary)]', sample: 'Toolbar actions, inspector labels, and request bar controls' },
                  { token: '--ds-text-code-studio', spec: '14px min mobile', cls: 'ds-type-code-studio ds-tabular text-[var(--ds-fg)]', sample: 'GET /api/users/42 -> 200 OK · 0.42 ms · 12.8 ms' },
                ].map((row) => (
                  <div key={row.token} className="grid items-baseline gap-1.5 px-5 py-3.5 sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-4">
                    <div className="min-w-0 font-mono">
                      <div className="text-xs font-medium text-[var(--ds-fg-secondary)]">{row.token}</div>
                      <div className="mt-0.5 ds-tabular text-[11px] text-[var(--ds-fg-subtle)]">{row.spec}</div>
                    </div>
                    <div className={`min-w-0 break-words ${row.cls}`}>{row.sample}</div>
                  </div>
                ))}
              </div>
            </div>

            <Grid12 flush>
              <ScrollReveal index={0} className="ds-col-half flex flex-col justify-between rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ds-fg)]">Inspector tabs</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--ds-fg-muted)]">
                    Keyboard arrow support (<kbd className="ds-kbd">←</kbd> <kbd className="ds-kbd">→</kbd>) with sliding active indicator and syntax-highlighted output wells.
                  </p>
                  <div className="mt-4 overflow-x-auto pb-1">
                    <SegmentedTabs
                      ariaLabel="Inspector tab demo"
                      value={microTab}
                      onChange={setMicroTab}
                      items={[
                        { id: 'response', label: 'Response', badge: '200' },
                        { id: 'trace', label: 'Trace', badge: '5' },
                        { id: 'error', label: 'Error' },
                        { id: 'explain', label: 'Explain' },
                      ]}
                    />
                  </div>
                </div>

                <div className="mt-3 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-1.5 font-mono text-[10px] text-[var(--ds-fg-muted)]">
                    <span className="uppercase tracking-wider">
                      {microTab === 'response' && 'application/json'}
                      {microTab === 'trace' && 'TelemetryObserver'}
                      {microTab === 'error' && 'nextrush.error.v1'}
                      {microTab === 'explain' && 'nextrush.explain.v1'}
                    </span>
                    <span
                      className={`ds-tabular rounded border px-1.5 py-0.5 font-semibold ${
                        microTab === 'error'
                          ? 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]'
                          : microTab === 'trace'
                            ? 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]'
                            : 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                      }`}
                    >
                      {microTab === 'response' && '200 OK'}
                      {microTab === 'trace' && '0.58 ms'}
                      {microTab === 'error' && '401'}
                      {microTab === 'explain' && 'MATCH'}
                    </span>
                  </div>
                  <pre className="ds-thin-scroll m-0 overflow-x-auto px-3.5 py-3 font-mono text-xs leading-relaxed">
                    <code>
                      {microTab === 'response' && (
                        <HighlightedBlock
                          mode="json"
                          code={'{\n  "user": "ada",\n  "track": "functional"\n}'}
                        />
                      )}
                      {microTab === 'trace' && (
                        <HighlightedBlock
                          mode="ts"
                          code={
                            "enter  timingMiddleware()  // 0.04 ms\nenter  authGuard()         // 0.18 ms\nhandle GET /api/profile    // 0.42 ms\nunwind timingMiddleware()  // 0.58 ms"
                          }
                        />
                      )}
                      {microTab === 'error' && (
                        <HighlightedBlock
                          mode="json"
                          code={
                            '{\n  "code": "UNAUTHORIZED",\n  "fix": "Send Authorization: Bearer <token>"\n}'
                          }
                        />
                      )}
                      {microTab === 'explain' && (
                        <HighlightedBlock
                          mode="json"
                          code={
                            '{\n  "match": "/api/profile",\n  "kind": "static",\n  "depth": 2\n}'
                          }
                        />
                      )}
                    </code>
                  </pre>
                </div>
              </ScrollReveal>

              <ScrollReveal index={1} className="ds-col-half flex flex-col justify-between rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ds-fg)]">Action feedback</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--ds-fg-muted)]">
                    Syntax-highlighted CLI copy confirmation and checkpoint assertion pass pulse.
                  </p>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ds-term-line)] bg-[var(--ds-term-bg)] px-3.5 py-2.5">
                    <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
                      <span style={{ color: 'var(--ds-term-prompt)' }}>$ </span>
                      <span style={{ color: 'var(--ds-term-cmd)' }}>bun</span>{' '}
                      <span style={{ color: 'var(--ds-term-fg)' }}>create</span>{' '}
                      <span style={{ color: 'var(--ds-term-url)' }}>nextrush</span>{' '}
                      <span style={{ color: 'var(--ds-term-str)' }}>my-api</span>
                    </code>
                    <CopyCheckButton value="bun create nextrush my-api" label="Copy" className="min-h-8 shrink-0 px-2.5" />
                  </div>

                  <div
                    key={checkpointPassKey}
                    className={`mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 ${
                      checkpointPassKey > 0
                        ? 'ds-checkpoint-pulse border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)]'
                        : 'border-[var(--ds-line-subtle)] bg-[var(--ds-code)]'
                    }`}
                  >
                    <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
                      <HighlightedLine text="expect(res.status).toBe(200)" mode="ts" />
                    </code>
                    <button
                      type="button"
                      onClick={() => setCheckpointPassKey((k) => k + 1)}
                      className="ds-focus ds-btn-press inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] px-2.5 text-xs font-semibold text-[var(--ds-ok-text)] hover:brightness-95"
                    >
                      <Check className="size-3.5" aria-hidden="true" />
                      {checkpointPassKey > 0 ? 'Passed' : 'Run check'}
                    </button>
                  </div>
                </div>
                <p className="mt-4 text-xs text-[var(--ds-fg-subtle)]">
                  All transitions respect <code className="ds-api">prefers-reduced-motion: reduce</code>.
                </p>
              </ScrollReveal>
            </Grid12>
          </div>
        </section>

        <section id="motion" className="ds-section-seam bg-[var(--ds-sidebar)] py-12 sm:py-14">
          <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-bun-text)]">
                02 · Request lifecycle and PipelineStepper
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Deterministic request flight and decorator detour arcs
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Step with <kbd className="ds-kbd">Space</kbd>, <kbd className="ds-kbd">Left</kbd>,{' '}
                <kbd className="ds-kbd">Right</kbd>, or <kbd className="ds-kbd">R</kbd>. Switch
                scenarios to verify 401 and 403 short-circuit detours.
              </p>
            </div>

            <MotionStage />

            <div className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5">
              <div className="mb-3">
                <h3 className="text-base font-semibold text-[var(--ds-fg)]">
                  Class controller PipelineStepper (Guard 403 and Throw 500 detours)
                </h3>
                <p className="mt-0.5 text-xs text-[var(--ds-fg-muted)]">
                  Desktop renders ResizeObserver-measured SVG detour arcs; mobile collapses into a left-gutter detour rail.
                </p>
              </div>
              <ClassPipelineVisualizer />
            </div>
          </div>
        </section>

        <section id="simulations" className="ds-section-seam mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-14">
          <div className="mb-7 max-w-2xl">
            <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-fn-text)]">
              03 · Interactive runtime visualizers (VisualStage v7)
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Direct edge-case inspection with synced source lines
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
              Every preset lands on its decisive frame immediately. Click any SVG node, preset, or
              code line to trace exact Segment Trie, Middleware Onion, DI Scope, or SSE behavior.
            </p>
          </div>
          <SimulationLab />
        </section>

        <section id="tracks" className="ds-section-seam bg-[var(--ds-sidebar)] py-12 sm:py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-7 max-w-2xl">
              <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-cls-text)]">
                04 · Separated track identity and ProjectExplorer
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Track-pure guides and project trees
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Humans and AI agents get separate static pages and separate{' '}
                <code className="ds-api">/llms-*.txt</code> bundles so Functional and Class-Based
                code never mix in one file.
              </p>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              <article
                className="ds-pastel-card ds-pastel-card-lift flex min-w-0 flex-col rounded-2xl border"
                style={{
                  '--ds-card-tint': 'var(--ds-fn)',
                  backgroundColor: 'var(--ds-card)',
                  borderColor: 'var(--ds-fn-border)',
                } as React.CSSProperties}
              >
                <div className="flex flex-1 flex-col p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs font-semibold"
                      style={{
                        backgroundColor: 'var(--ds-fn-wash)',
                        borderColor: 'var(--ds-fn-border)',
                        color: 'var(--ds-fn-text)',
                      }}
                    >
                      ƒ Functional track
                    </span>
                    <code className="font-mono text-xs text-[var(--ds-fg-subtle)]">/learn/functional/*</code>
                  </div>
                  <h3 className="text-lg font-semibold tracking-tight">Direct handlers, zero DI</h3>
                  <p className="mt-1.5 min-h-[2.75rem] text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                    Pure functions with <code className="ds-api">createApp</code>,{' '}
                    <code className="ds-api">createRouter</code>, and{' '}
                    <code className="ds-api">(ctx, next)</code>. Paired with{' '}
                    <code className="ds-chip bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]">
                      /llms-functional.txt
                    </code>.
                  </p>
                  <div
                    className="mt-4 flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
                    style={{ boxShadow: 'var(--ds-shadow-l2)' }}
                  >
                    <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                      <span className="inline-flex items-center gap-2">
                        <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
                          TS
                        </span>
                        <span className="font-medium text-[var(--ds-fg)]">src/routes/users.ts</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(FUNCTIONAL_SNIPPET, 'fn-track')}
                        aria-label="Copy functional snippet"
                        className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-1 hover:text-[var(--ds-fg)]"
                      >
                        {copiedKey === 'fn-track' ? <Check className="size-3 text-[var(--ds-ok-text)]" /> : <Copy className="size-3" />}
                        {copiedKey === 'fn-track' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="ds-thin-scroll flex-1 overflow-x-auto bg-[var(--ds-card)] p-4 font-mono text-[12px] leading-[1.72]">
                      <code>
                        <HighlightedBlock code={FUNCTIONAL_SNIPPET} />
                      </code>
                    </pre>
                  </div>
                </div>
              </article>

              <article
                className="ds-pastel-card ds-pastel-card-lift flex min-w-0 flex-col rounded-2xl border"
                style={{
                  '--ds-card-tint': 'var(--ds-cls)',
                  backgroundColor: 'var(--ds-card)',
                  borderColor: 'var(--ds-cls-border)',
                } as React.CSSProperties}
              >
                <div className="flex flex-1 flex-col p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs font-semibold"
                      style={{
                        backgroundColor: 'var(--ds-cls-wash)',
                        borderColor: 'var(--ds-cls-border)',
                        color: 'var(--ds-cls-text)',
                      }}
                    >
                      @ Class-Based track
                    </span>
                    <code className="font-mono text-xs text-[var(--ds-fg-subtle)]">/learn/class/*</code>
                  </div>
                  <h3 className="text-lg font-semibold tracking-tight">Structured controllers and DI</h3>
                  <p className="mt-1.5 min-h-[2.75rem] text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                    Pure <code className="ds-api">nextrush/class</code> controllers with{' '}
                    <code className="ds-api">static readonly inject</code>. Paired with{' '}
                    <code className="ds-chip bg-[var(--ds-cls-wash)] text-[var(--ds-cls-text)]">
                      /llms-class.txt
                    </code>.
                  </p>
                  <div
                    className="mt-4 flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
                    style={{ boxShadow: 'var(--ds-shadow-l2)' }}
                  >
                    <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                      <span className="inline-flex items-center gap-2">
                        <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
                          TS
                        </span>
                        <span className="font-medium text-[var(--ds-fg)]">src/users.controller.ts</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(CLASS_SNIPPET, 'cls-track')}
                        aria-label="Copy class snippet"
                        className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-1 hover:text-[var(--ds-fg)]"
                      >
                        {copiedKey === 'cls-track' ? <Check className="size-3 text-[var(--ds-ok-text)]" /> : <Copy className="size-3" />}
                        {copiedKey === 'cls-track' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="ds-thin-scroll flex-1 overflow-x-auto bg-[var(--ds-card)] p-4 font-mono text-[12px] leading-[1.72]">
                      <code>
                        <HighlightedBlock code={CLASS_SNIPPET} />
                      </code>
                    </pre>
                  </div>
                </div>
              </article>
            </div>

            <div className="mt-6">
              <ProjectExplorer />
            </div>
          </div>
        </section>

        <section id="code" className="ds-section-seam mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-14">
          <div className="mb-7 max-w-2xl">
            <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-link)]">
              05 · Code &amp; Diagnostics
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Interactive code, errors, and contracts
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
              One consistent set of blocks for reading code, spotting safe vs unsafe patterns,
              and inspecting API contracts.
            </p>
          </div>

          <CodeWorkbench />

          <AnatomyCanvas
            title="Annotated route handler anatomy"
            filename="src/index.ts"
            track="fn"
            lines={ANATOMY_LINES}
            callouts={ANATOMY_CALLOUTS}
          />

          <ErrorShieldVisualizer />

          <PatternCompare
            title="Bounded body parsing in L1 handlers"
            track="fn"
            avoid={{
              label: 'Unbounded raw req.arrayBuffer()',
              filename: 'src/upload.ts',
              code: `app.post('/upload', async (ctx) => {\n  const buf = await ctx.raw.req.arrayBuffer();\n  ctx.json({ bytes: buf.byteLength });\n});`,
              consequence: 'Bypasses maxBodySize and allows an attacker to exhaust runtime memory.',
            }}
            use={{
              label: 'Streamed limit via ctx.readBody()',
              filename: 'src/upload.ts',
              code: `app.post('/upload', async (ctx) => {\n  const data = await ctx.readBody();\n  ctx.json({ ok: true, size: data.size });\n});`,
              consequence: 'Enforces app maxBodySize via readStreamBounded() and returns HTTP 413 cleanly.',
            }}
          />

          <ContractStrip />

          <div className="mt-10 space-y-6">
            <div className="max-w-2xl">
              <h3 className="text-xl font-semibold tracking-tight text-[var(--ds-fg)]">
                Locked docs primitives (Core Concepts baseline)
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Live previews of the tactile pastel cards and obsidian terminal used across{' '}
                <code className="ds-api">routing</code>, <code className="ds-api">errors</code>,{' '}
                <code className="ds-api">middleware</code>, and{' '}
                <code className="ds-api">context</code>.
              </p>
            </div>

            <TerminalRun
              command="bun server.ts"
              defaultOpen
              outputs={[
                {
                  label: 'GET /api/health',
                  status: '200 OK',
                  statusTone: 'ok',
                  request: 'curl -i http://localhost:3000/api/health',
                  log: 'GET /api/health -> 200 (0.4ms)',
                  json: '{\n  "ok": true,\n  "runtime": "bun"\n}',
                },
                {
                  label: 'GET /api/v1/me',
                  status: '401 Unauthorized',
                  statusTone: 'err',
                  request: 'curl -i http://localhost:3000/api/v1/me',
                  log: 'GET /api/v1/me -> 401 (0.2ms)',
                  json: '{\n  "code": "UNAUTHORIZED",\n  "message": "Missing bearer token"\n}',
                },
              ]}
            />

            <CheckListCard tone="ok" pill="Summary" cols={2}>
              <CheckItem tone="ok">
                Static routes resolve in O(1) via a Map before walking the Segment Trie.
              </CheckItem>
              <CheckItem tone="ok">
                Dynamic constraints reject malformed segments cleanly during traversal.
              </CheckItem>
            </CheckListCard>

            <TradeoffGrid>
              <TradeoffCard kind="benefits">
                Zero per-request regex backtracking and predictable tail latency on large APIs.
              </TradeoffCard>
              <TradeoffCard kind="costs">
                Route tables compile once at startup; mutating routes after ready() throws APP_FROZEN.
              </TradeoffCard>
            </TradeoffGrid>

            <DecisionCards variant="stack">
              <DecisionCard verdict="use" pillLabel="Use the built-in router when">
                You want static, constrained param, wildcard, and mounted sub-router support out of the box.
              </DecisionCard>
              <DecisionCard verdict="avoid" pillLabel="Avoid custom matching until">
                A benchmark on your own route table proves routing is your actual bottleneck.
              </DecisionCard>
            </DecisionCards>

            <MistakeList>
              <Mistake
                title="Calling next() twice in middleware"
                symptom="Rejects with MIDDLEWARE_MULTIPLE_NEXT during request dispatch."
                cause="A branch calls await next() and falls through to another await next()."
                fix="Always return immediately after short-circuiting or writing a response."
              />
            </MistakeList>
          </div>
        </section>

        <section id="components" className="ds-section-seam bg-[var(--ds-sidebar)] py-12 sm:py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-7 max-w-2xl">
              <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-bun-text)]">
                06 · Diagrams, API tables, typography, and core UI primitives
              </p>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Reusable documentation building blocks
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                Runtime chips, shared InstallPill, RuntimeDiffStrip, strict OKLCH Mermaid
                DiagramFrame, ApiTable, 12-role type scale, callouts, setup stepper, and 4 feedback
                states.
              </p>
            </div>
            <ComponentLibrary />
          </div>
        </section>

        <section id="architecture" className="ds-section-seam mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-14">
          <div className="mb-7 max-w-2xl">
            <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-link)]">
              07 · 4-Tab IA, Command Search, CLI Showcase, and Prose Specimen
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Navigation structure, command search, and copy discipline
            </h2>
          </div>

          <div className="grid gap-6 lg:grid-cols-[270px_minmax(0,1fr)]">
            <aside
              className="min-w-0 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-sidebar)] p-4 lg:sticky lg:top-20 lg:self-start"
              style={{ boxShadow: 'var(--ds-shadow-l2)' }}
            >
              <p className="mb-3 px-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                4-Tab Docs Sidebar
              </p>
              <ul className="m-0 list-none space-y-1 p-0">
                {SIDEBAR_SECTIONS.map((sec) => {
                  const Icon = sec.icon;
                  const active = sec.id === activeIa.id;
                  return (
                    <li key={sec.id}>
                      <button
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setActiveIaId(sec.id)}
                        className="ds-focus relative flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-[var(--ds-card)]"
                        style={{
                          backgroundColor: active ? 'var(--ds-card)' : 'transparent',
                          fontWeight: active ? 600 : 500,
                          boxShadow: active ? 'var(--ds-shadow-l2)' : 'none',
                        }}
                      >
                        {active ? (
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
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="mt-4 space-y-2 border-t border-[var(--ds-line)] pt-3">
                <div className="flex items-center justify-between rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-2.5 py-2 font-mono text-xs text-[var(--ds-fg-muted)]">
                  <span>Primary runtime</span>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ds-bun-text)]">
                    <span className="size-1.5 rounded-full bg-[var(--ds-bun)]" aria-hidden="true" />
                    Bun
                  </span>
                </div>
                <div className="flex items-center justify-between px-2 py-1 text-xs text-[var(--ds-fg-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <LifeBuoy className="size-3.5" aria-hidden="true" />
                    Support &amp; GitHub
                  </span>
                  <span className="font-mono text-[10px]">Footer</span>
                </div>
              </div>
            </aside>

            <div className="flex min-w-0 flex-col gap-6">
              <div
                className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
                style={{ boxShadow: 'var(--ds-shadow-l3)' }}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-[var(--ds-fg)]">
                    Active section: {activeIa.label}
                  </h3>
                  <span className="font-mono text-[11px] text-[var(--ds-fg-subtle)]">
                    {activeIa.count} pages
                  </span>
                </div>
                <p className="mb-4 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                  {activeIa.summary}
                </p>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {SECTION_PAGES[activeIa.id].map((page) => (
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

              <SearchPreview />

              <TerminalPreview />

              <ProseSpecimen />

              <div className="rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5" style={{ boxShadow: 'var(--ds-shadow-l3)' }}>
                <h3 className="mb-3 text-base font-semibold">Framework integration slots</h3>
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
            NextRush Design System v7.1 preview at <code className="ds-api">/design-system</code>
          </span>
          <Link href="/" className="ds-focus font-medium text-[var(--ds-link)] hover:underline">
            Return to home
          </Link>
        </div>
      </footer>
    </div>
  );
}

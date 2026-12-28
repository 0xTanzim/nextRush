import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, ArrowRight, Braces, CheckCircle2, Cloud, Database, Flag, Gauge, Globe2, GraduationCap, Layers, MapPin, Package, Puzzle, Search, ShieldCheck, Sparkles, Timer, Zap } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';

export type StageStep = { label: string; accent?: boolean };

export function StageLabel({
  active,
  steps,
  note,
}: {
  active: string;
  steps: StageStep[];
  note: string;
}) {
  const activeIndex = steps.findIndex((s) => s.label === active);
  return (
    <section className="stage-label not-prose" aria-label="Position on the request flow">
      <div className="stage-label__map" aria-hidden>
        {steps.map((s, i) => {
          const isActive = i === activeIndex;
          const accentTint = s.accent ? 'var(--accent-soft)' : 'var(--text-subtle)';
          return (
            <span
              key={s.label}
              className="stage-label__stop"
              data-active={isActive ? '' : undefined}
              style={
                isActive
                  ? { color: 'var(--text-primary)', borderColor: 'var(--brand-link)', background: 'var(--brand-wash)' }
                  : { color: 'var(--text-subtle)', borderColor: 'transparent', background: 'transparent' }
              }
            >
              {s.label}
              {isActive ? <MapPin className="stage-label__pin" aria-hidden /> : null}
              {i < steps.length - 1 ? <span className="stage-label__sep" style={{ color: accentTint }}>·</span> : null}
            </span>
          );
        })}
      </div>
      <p className="stage-label__note">{note}</p>
    </section>
  );
}

export function RecapCheckpoint({ act, items }: { act: string; items: string[] }) {
  return (
    <section className="recap-checkpoint not-prose" aria-label={`What you now understand — ${act}`}>
      <header className="recap-checkpoint__header">
        <CheckCircle2 className="recap-checkpoint__icon" aria-hidden />
        <span className="recap-checkpoint__title">What you now understand · {act}</span>
      </header>
      <ul className="recap-checkpoint__list">
        {items.map((item) => (
          <li key={item} className="recap-checkpoint__item">
            <span className="recap-checkpoint__check" aria-hidden>✓</span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export type ActNavItem = {

  href: string;

  n: number | string;

  label: string;
};

export function ActNav({ acts }: { acts: ActNavItem[] }) {
  return (
    <nav className="act-nav not-prose" aria-label="Acts on this page">
      <ol className="act-nav__list">
        {acts.map((a) => (
          <li key={a.href} className="act-nav__item">
            <a href={`#${a.href}`} className="act-nav__link">
              <span className="act-nav__n" aria-hidden>{a.n}</span>
              <span className="act-nav__label">{a.label}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

const highlightIcons: Record<string, LucideIcon> = {
  zap: Zap,
  globe: Globe2,
  code: Sparkles,
  layers: Layers,
  gauge: Gauge,
  package: Package,
  puzzle: Puzzle,
  database: Database,
  braces: Braces,
  search: Search,
  alert: AlertTriangle,
};

export function DocHero({ eyebrow, children }: { eyebrow?: string; children: ReactNode }) {
  return (
    <div className="doc-hero not-prose relative mb-7 overflow-hidden rounded-2xl border border-[var(--color-fd-border)] bg-[var(--surface-feature)] px-5 py-5 sm:px-6 sm:py-6">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,var(--brand-wash)_0%,transparent_60%)]"
      />
      <div className="relative z-10">
        {eyebrow ? (
          <p className="mb-2.5 text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-[var(--brand-link)]">
            {eyebrow}
          </p>
        ) : null}
        <div className="doc-hero__body text-[0.95rem] leading-[1.65] text-[var(--text-secondary)] sm:text-[1rem] [&>p+p]:mt-2.5 [&_a:not([class*='doc-hero__cta'])]:font-medium [&_a:not([class*='doc-hero__cta'])]:text-[var(--brand-doc-link)] [&_a:not([class*='doc-hero__cta'])]:underline-offset-4 hover:[&_a:not([class*='doc-hero__cta'])]:text-[var(--brand-hover)] [&_strong]:font-semibold [&_strong]:text-[var(--text-primary)]">
          {children}
        </div>
      </div>
    </div>
  );
}

export type PageMetaIcon =
  | 'clock'
  | 'level'
  | 'zap'
  | 'shield'
  | 'globe'
  | 'cloud'
  | 'layers'
  | 'package'
  | 'flag'
  | 'sparkles'
  | 'check'
  | 'code';

export const pageMetaIcons: Record<PageMetaIcon, LucideIcon> = {
  clock: Timer,
  level: GraduationCap,
  zap: Zap,
  shield: ShieldCheck,
  globe: Globe2,
  cloud: Cloud,
  layers: Layers,
  package: Package,
  flag: Flag,
  sparkles: Sparkles,
  check: CheckCircle2,
  code: Braces,
};

export type PageMetaItem = {
  icon: PageMetaIcon;
  value: string;
  label: string;
};

export function PageMeta({ items }: { items: PageMetaItem[] }) {
  return (
    <ul
      className="page-meta not-prose"
      aria-label="Page summary"
      style={{ '--page-meta-cols': items.length } as CSSProperties}
    >
      {items.map((item) => {
        const Icon = pageMetaIcons[item.icon];
        return (
          <li key={`${item.label}-${item.value}`} className="page-meta__cell">
            <span className="page-meta__icon" aria-hidden>
              <Icon className="size-4" strokeWidth={2} />
            </span>
            <span className="page-meta__text">
              <span className="page-meta__value">{item.value}</span>
              <span className="page-meta__label">{item.label}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function DocHeroPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-fd-border)] bg-[color-mix(in_srgb,var(--color-fd-muted)_55%,transparent)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
      {children}
    </span>
  );
}

export function DocStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="doc-stat flex flex-col rounded-xl border border-transparent px-3.5 py-3 transition-colors hover:border-[var(--color-fd-border)]">
      <span className="text-[0.65rem] font-medium uppercase tracking-wider text-[var(--text-muted)]">
        {label}
      </span>
      <span className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)] md:text-xl">
        {value}
      </span>
      {hint ? (
        <span className="mt-0.5 text-xs leading-snug text-[var(--text-secondary)]">{hint}</span>
      ) : null}
    </div>
  );
}

export function DocStatStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`doc-stat-strip not-prose my-8 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-3 ${className ?? ''}`}
    >
      {children}
    </div>
  );
}

export type BenchmarkFrameworkId =
  | 'raw-node'
  | 'nextrush'
  | 'fastify'
  | 'hono'
  | 'koa'
  | 'express'
  | 'other';

export type BenchmarkBarItem = {
  label: string;
  value: number;
  detail?: string;

  accent?: 'blue' | 'cyan' | 'purple' | 'green' | 'muted' | 'amber' | 'orange' | 'rose';

  framework?: BenchmarkFrameworkId;

  highlight?: boolean;

  rank?: number;
};

type BenchmarkTone = {

  bar: string;

  swatch: string;

  glow: string;
};

const FRAMEWORK_TONE: Record<BenchmarkFrameworkId, BenchmarkTone> = {

  'raw-node': {
    bar: 'from-amber-400 to-yellow-300',
    swatch: 'bg-amber-400',
    glow: 'shadow-[0_0_18px_color-mix(in_srgb,#E69F00_28%,transparent)]',
  },
  nextrush: {
    bar: 'from-[#F16913] to-[#DB5E10]',
    swatch: 'bg-[#F16913]',
    glow: 'shadow-[0_0_22px_color-mix(in_srgb,var(--brand-link)_40%,transparent)]',
  },
  fastify: {
    bar: 'from-emerald-500 to-teal-400',
    swatch: 'bg-emerald-500',
    glow: 'shadow-[0_0_16px_color-mix(in_srgb,#009E73_24%,transparent)]',
  },
  hono: {
    bar: 'from-orange-500 to-amber-400',
    swatch: 'bg-orange-500',
    glow: 'shadow-[0_0_16px_color-mix(in_srgb,#D55E00_22%,transparent)]',
  },
  koa: {
    bar: 'from-fuchsia-500 to-pink-400',
    swatch: 'bg-fuchsia-400',
    glow: 'shadow-[0_0_14px_color-mix(in_srgb,#CC79A7_22%,transparent)]',
  },
  express: {
    bar: 'from-blue-600 to-blue-400',
    swatch: 'bg-blue-500',
    glow: 'shadow-[0_0_14px_color-mix(in_srgb,#0072B2_22%,transparent)]',
  },
  other: {
    bar: 'from-slate-500 to-slate-400',
    swatch: 'bg-slate-400',
    glow: '',
  },
};

const LEGACY_ACCENT: Record<NonNullable<BenchmarkBarItem['accent']>, BenchmarkTone> = {
  blue: FRAMEWORK_TONE.nextrush,
  cyan: FRAMEWORK_TONE.fastify,
  purple: FRAMEWORK_TONE.koa,
  green: FRAMEWORK_TONE['raw-node'],
  muted: FRAMEWORK_TONE.other,
  amber: FRAMEWORK_TONE['raw-node'],
  orange: FRAMEWORK_TONE.hono,
  rose: FRAMEWORK_TONE.koa,
};

function resolveBenchmarkTone(item: BenchmarkBarItem): BenchmarkTone {
  if (item.framework) return FRAMEWORK_TONE[item.framework];
  if (item.accent) return LEGACY_ACCENT[item.accent];

  const l = item.label.toLowerCase();
  if (l.includes('nextrush')) return FRAMEWORK_TONE.nextrush;
  if (l.includes('raw') || l.includes('baseline')) return FRAMEWORK_TONE['raw-node'];
  if (l.includes('fastify')) return FRAMEWORK_TONE.fastify;
  if (l.includes('hono')) return FRAMEWORK_TONE.hono;
  if (l.includes('koa')) return FRAMEWORK_TONE.koa;
  if (l.includes('express')) return FRAMEWORK_TONE.express;
  return FRAMEWORK_TONE.other;
}

function isHighlighted(item: BenchmarkBarItem): boolean {
  if (typeof item.highlight === 'boolean') return item.highlight;
  if (item.framework === 'nextrush') return true;
  return item.label.toLowerCase().includes('nextrush');
}

function formatBenchmarkValue(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString();

  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

export function BenchmarkBars({
  title,
  description,
  items,
  suffix = ' RPS',
  legend,
  showRelative = true,
  compact = false,
}: {
  title: string;
  description?: string;
  items: BenchmarkBarItem[];
  suffix?: string;

  legend?: string;

  showRelative?: boolean;

  compact?: boolean;
}) {
  const max = Math.max(...items.map((item) => item.value), 1);
  const defaultLegend =
    suffix.trim() === '%'
      ? 'of scenario best · higher is better'
      : suffix.trim() === 'pts' || suffix.includes('pts')
        ? 'points · higher is better'
        : 'req/s · higher is better';
  const relativeEnabled = showRelative && suffix.trim() !== '%';

  return (
    <section
      className={`not-prose overflow-hidden rounded-2xl border border-[var(--color-fd-border)] bg-[var(--color-fd-card)] ${
        compact ? 'my-5 p-4 md:p-5' : 'my-8 p-5 md:p-6'
      }`}
      style={{
        backgroundImage:
          'linear-gradient(165deg, color-mix(in srgb, var(--color-fd-card) 94%, transparent), color-mix(in srgb, var(--brand-link) 6%, var(--color-fd-card)))',
        boxShadow:
          '0 1px 0 0 color-mix(in srgb, white 6%, transparent), 0 28px 64px -40px color-mix(in srgb, var(--brand-link) 35%, transparent)',
      }}
    >
      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-base font-semibold tracking-tight text-[var(--text-primary)] md:text-lg">
            {title}
          </h3>
          {description ? (
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
              {description}
            </p>
          ) : null}
        </div>
        <span className="shrink-0 self-start rounded-full border border-[var(--color-fd-border)] bg-[color-mix(in_srgb,var(--color-fd-muted)_50%,transparent)] px-2.5 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
          {legend ?? defaultLegend}
        </span>
      </div>

      <ul className={compact ? 'space-y-3' : 'space-y-3.5'} aria-label={title}>
        {items.map((item, index) => {
          const pctOfMax = (item.value / max) * 100;

          const width = `${Math.min(Math.max(pctOfMax, 4), 100)}%`;
          const style = { '--benchmark-width': width } as CSSProperties;
          const tone = resolveBenchmarkTone(item);
          const highlighted = isHighlighted(item);
          const rank = item.rank ?? index + 1;

          return (
            <li
              key={item.label}
              className={`grid gap-1.5 rounded-xl px-2.5 py-2 transition-colors ${
                highlighted
                  ? 'bg-[color-mix(in_srgb,var(--brand-link)_8%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--brand-link)_28%,var(--color-fd-border))]'
                  : 'hover:bg-[color-mix(in_srgb,var(--color-fd-muted)_35%,transparent)]'
              }`}
            >
              <div className="flex items-baseline justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_srgb,var(--color-fd-muted)_70%,transparent)] font-mono text-[0.65rem] font-semibold tabular-nums text-[var(--text-muted)]"
                    aria-label={`Rank ${rank}`}
                  >
                    {rank}
                  </span>
                  <span
                    aria-hidden
                    className={`size-2 shrink-0 rounded-full ${tone.swatch}`}
                  />
                  <span
                    className={`truncate text-sm ${
                      highlighted
                        ? 'font-semibold text-[var(--text-primary)]'
                        : 'font-medium text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </span>
                  {highlighted ? (
                    <span className="hidden rounded-full bg-[color-mix(in_srgb,var(--brand-link)_18%,transparent)] px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wider text-[var(--brand-link)] sm:inline">
                      target
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-baseline gap-2">
                  {relativeEnabled ? (
                    <span className="hidden font-mono text-[0.7rem] tabular-nums text-[var(--text-muted)] sm:inline">
                      {Math.round(pctOfMax)}%
                    </span>
                  ) : null}
                  <span className="font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                    {formatBenchmarkValue(item.value)}
                    <span className="ml-0.5 text-xs font-medium text-[var(--text-muted)]">
                      {suffix}
                    </span>
                  </span>
                </div>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--color-fd-muted)_55%,transparent)] ring-1 ring-inset ring-[var(--color-fd-border)]">
                <div
                  className={`h-full w-[var(--benchmark-width)] rounded-full bg-gradient-to-r ${tone.bar} ${tone.glow} transition-[width] duration-500 ease-out`}
                  style={style}
                />
              </div>
              {item.detail ? (
                <p className="pl-7 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {item.detail}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function BenchmarkLegend({
  items = [
    { framework: 'raw-node', label: 'Raw Node.js' },
    { framework: 'nextrush', label: 'NextRush v3' },
    { framework: 'fastify', label: 'Fastify' },
    { framework: 'hono', label: 'Hono' },
    { framework: 'koa', label: 'Koa' },
    { framework: 'express', label: 'Express' },
  ],
}: {
  items?: Array<{ framework: BenchmarkFrameworkId; label: string }>;
}) {
  return (
    <ul
      className="not-prose my-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[var(--color-fd-border)] bg-[color-mix(in_srgb,var(--color-fd-muted)_35%,var(--color-fd-card))] px-4 py-3"
      aria-label="Framework color legend"
    >
      {items.map((item) => {
        const tone = FRAMEWORK_TONE[item.framework];
        return (
          <li key={item.framework} className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span aria-hidden className={`size-2.5 rounded-full ${tone.swatch}`} />
            <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
          </li>
        );
      })}
    </ul>
  );
}

export type BenchmarkCardItem = {
  label: string;
  value: string;
  detail: string;

  tone?: 'nextrush' | 'baseline' | 'neutral' | 'warn';
};

const CARD_TONE: Record<NonNullable<BenchmarkCardItem['tone']>, string> = {
  nextrush: 'from-[#F16913] to-[#DB5E10]',
  baseline: 'from-amber-400 to-yellow-300',
  neutral: 'from-slate-400 to-slate-300',
  warn: 'from-orange-500 to-amber-400',
};

export function BenchmarkCardGrid({ items }: { items: BenchmarkCardItem[] }) {
  return (
    <div className="not-prose my-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => {
        const rail = CARD_TONE[item.tone ?? 'neutral'];
        return (
          <div
            key={item.label}
            className="group relative overflow-hidden rounded-2xl border border-[var(--color-fd-border)] bg-[var(--color-fd-card)] p-5 shadow-[0_1px_0_0_color-mix(in_srgb,white_6%,transparent)] transition-all hover:-translate-y-0.5 hover:border-[color-mix(in_srgb,var(--brand-link)_32%,var(--color-fd-border))] hover:shadow-[0_16px_40px_-28px_color-mix(in_srgb,var(--brand-link)_40%,transparent)]"
          >
            <div
              aria-hidden
              className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${rail}`}
            />
            <div
              aria-hidden
              className="absolute -right-10 -top-10 size-28 rounded-full bg-[radial-gradient(circle,color-mix(in_srgb,var(--brand-link)_14%,transparent)_0%,transparent_70%)] transition-transform duration-300 group-hover:scale-125"
            />
            <p className="relative text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">
              {item.label}
            </p>
            <p className="relative mt-3 font-mono text-2xl font-semibold tabular-nums tracking-tight text-[var(--text-primary)]">
              {item.value}
            </p>
            <p className="relative mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              {item.detail}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function CompareGrid({ children }: { children: ReactNode }) {

  return (
    <div className="not-prose my-10 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {children}
    </div>
  );
}

export function CompareItem({
  name,
  bestFor,
  tradeoff,
  migrateHref,
  migrateLabel,
}: {
  name: string;

  bestFor: string;

  tradeoff: string;

  migrateHref?: string;

  migrateLabel?: string;
}) {
  return (

    <div className="flex h-full flex-col gap-3 rounded-xl border border-[var(--color-fd-border)] bg-[var(--color-fd-card)] p-5">
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{name}</h3>
      <dl className="flex flex-col gap-3 text-sm leading-snug">
        <div className="flex flex-col gap-1">
          <dt className="flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-[var(--ds-text-muted)]">
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)] text-[var(--status-success-text)]"><CheckCircle2 className="size-3" strokeWidth={2.5} aria-hidden /></span>
            Best for
          </dt>
          <dd className="text-[0.95rem] font-semibold leading-snug text-[var(--text-primary)]">
            {bestFor}
          </dd>
        </div>
        <div className="flex flex-col gap-1 border-t border-[var(--color-fd-border)] pt-2.5">
          <dt className="flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-[var(--ds-text-muted)]">
            <span className="inline-flex size-5 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--status-warning)_16%,transparent)] text-[var(--status-warning-text)]"><AlertTriangle className="size-3" strokeWidth={2.5} aria-hidden /></span>
            Tradeoff
          </dt>
          <dd className="text-[0.8125rem] leading-relaxed text-[var(--text-secondary)]">
            {tradeoff}
          </dd>
        </div>
      </dl>
      {migrateHref ? (
        <a
          href={migrateHref}
          className="mt-auto inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--color-fd-border)] px-3 py-1.5 text-sm font-semibold text-[var(--brand-link)] transition-colors hover:border-[var(--brand-link)] hover:bg-[color-mix(in_srgb,var(--brand-link)_8%,transparent)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2"
        >
          {migrateLabel ?? `Migrate from ${name}`}
          <ArrowRight className="size-3.5" aria-hidden />
        </a>
      ) : null}
    </div>
  );
}

export function HighlightGrid({ children, twoCol }: { children: ReactNode; twoCol?: boolean }) {
  return (
    <div
      className={`not-prose my-8 grid grid-cols-1 gap-4 sm:grid-cols-2 ${twoCol ? '' : 'lg:grid-cols-3'}`}
    >
      {children}
    </div>
  );
}

export function HighlightItem({
  icon,
  title,
  description,
}: {
  icon: keyof typeof highlightIcons;
  title: string;
  description: string;
}) {
  const Icon = highlightIcons[icon] ?? Package;
  return (
    <div className="flex gap-4 rounded-xl border border-[var(--color-fd-border)] bg-[var(--color-fd-card)] p-4 transition-colors hover:border-[color-mix(in_srgb,var(--learning-middleware)_25%,var(--color-fd-border))]">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--brand-link)_12%,transparent)] text-[var(--brand-link)] ring-1 ring-[color-mix(in_srgb,var(--brand-link)_22%,transparent)]">
        <Icon className="size-5" strokeWidth={1.75} aria-hidden />
      </div>
      <div className="min-w-0">
        <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{description}</p>
      </div>
    </div>
  );
}

const docTableShell =
  'not-prose my-6 overflow-x-auto rounded-xl border border-[var(--color-fd-border)] bg-[var(--color-fd-card)] shadow-[0_1px_0_0_color-mix(in_srgb,white_6%,transparent)] dark:shadow-[inset_0_1px_0_0_hsla(220,20%,100%,0.04)]';

const docTableInner =
  '[&_table]:m-0 [&_table]:w-full [&_table]:min-w-[min(100%,520px)] [&_table]:border-collapse [&_table]:text-sm [&_caption]:mb-2 [&_caption]:text-left [&_caption]:text-xs [&_caption]:text-[var(--text-muted)] ' +
  '[&_thead]:bg-[var(--surface-table-head)] [&_th]:border-b [&_th]:border-[var(--color-fd-border)] [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-[var(--text-primary)] ' +
  '[&_td]:border-b [&_td]:border-[var(--color-fd-border)] [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top [&_td]:text-[var(--text-secondary)] [&_td]:leading-relaxed [&_tbody_tr:last-child_td]:border-b-0 ' +
  '[&_tbody_tr:hover]:bg-[color-mix(in_srgb,var(--color-fd-muted)_35%,transparent)] [&_code]:rounded [&_code]:bg-[color-mix(in_srgb,var(--color-fd-muted)_80%,transparent)] [&_code]:px-1 [&_code]:py-px [&_code]:text-[0.85em] ' +
  '[&_a]:font-medium [&_a]:text-[var(--brand-doc-link)] [&_a]:underline [&_a]:decoration-[color-mix(in_srgb,var(--brand-doc-link)_40%,transparent)] [&_a]:underline-offset-2 hover:[&_a]:text-[var(--brand-hover)]';

export function DocTableWrap({ children }: { children: ReactNode }) {
  return <div className={`${docTableShell} ${docTableInner}`}>{children}</div>;
}

export type DocPageOutlineItem = {
  href: string;
  title: string;
  description: string;
};

export function DocPageOutline({ items }: { items: DocPageOutlineItem[] }) {
  return (
    <nav aria-label="Sections on this page" className="not-prose my-8">
      <ul className="divide-y divide-[color-mix(in_srgb,var(--color-fd-border)_85%,transparent)] overflow-hidden rounded-xl border border-[var(--color-fd-border)] bg-[var(--color-fd-card)]">
        {items.map((item) => (
          <li key={item.href}>
            <a
              href={item.href}
              className="group flex gap-3 px-4 py-3.5 transition-colors hover:bg-[color-mix(in_srgb,var(--color-fd-muted)_45%,var(--color-fd-card))] sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--brand-link)]">
                  {item.title}
                </span>
                <span className="mt-0.5 block text-sm text-[var(--text-secondary)]">
                  {item.description}
                </span>
              </div>
              <ArrowRight
                className="size-4 shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100 sm:opacity-60"
                aria-hidden
              />
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function DocSectionEyebrow({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p
      id={id}
      className="not-prose mb-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[var(--text-subtle)]"
    >
      {children}
    </p>
  );
}

export type DocPrerequisiteItem = { label: string; value: string };

export function DocPrerequisiteGrid({ items }: { items: DocPrerequisiteItem[] }) {
  return (
    <div className="not-prose my-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-xl border border-[var(--color-fd-border)] bg-[color-mix(in_srgb,var(--color-fd-muted)_40%,var(--color-fd-card))] px-4 py-3.5 shadow-[inset_0_1px_0_0_hsla(220,20%,100%,0.04)]"
        >
          <p className="text-[0.65rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {item.label}
          </p>
          <p className="mt-2 text-sm font-medium leading-snug text-[var(--text-primary)]">
            {item.value}
          </p>
        </div>
      ))}
    </div>
  );
}

export function Takeaways({ children }: { children: ReactNode }) {
  return <ol className="takeaway-list">{children}</ol>;
}

export function Takeaway({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="takeaway-item">
      <span className="takeaway-item__title">{title}</span>
      <div className="takeaway-item__body">{children}</div>
    </li>
  );
}

export function PitfallCards({ children }: { children: ReactNode }) {
  return <div className="pitfall-cards not-prose">{children}</div>;
}

export function PitfallCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="pitfall-card">
      <span className="pitfall-card__icon" aria-hidden>
        <AlertTriangle className="size-4" strokeWidth={2.25} />
      </span>
      <div>
        <h3>{title}</h3>
        <div className="pitfall-card__body">{children}</div>
      </div>
    </div>
  );
}

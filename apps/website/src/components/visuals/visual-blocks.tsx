import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Info,
  Layers,
  type LucideIcon,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { Children, type CSSProperties, isValidElement, type ReactNode } from 'react';

export type VisualBlockTone = 'fn' | 'cls' | 'bun' | 'ok' | 'warn' | 'err' | 'info';
export type DecisionVerdict = 'use' | 'avoid' | 'alt';
export type DecisionLayoutVariant = 'stack' | 'grid';
export type DisclosureTone = 'warn' | 'err' | 'info';
export type TradeoffKind = 'benefits' | 'costs' | 'alternatives' | 'chosen';

interface ToneStyle {
  readonly accent: string;
  readonly wash: string;
  readonly text: string;
  readonly border: string;
  readonly pillBg: string;
  readonly icon: LucideIcon;
  readonly label: string;
}

const TONE_STYLES: Readonly<Record<VisualBlockTone, ToneStyle>> = {
  fn: {
    accent: 'var(--ds-fn)',
    wash: 'color-mix(in srgb, var(--ds-fn) 7.5%, var(--ds-card))',
    text: 'var(--ds-fn-text)',
    border: 'color-mix(in srgb, var(--ds-fn) 26%, var(--ds-line))',
    pillBg: 'color-mix(in srgb, var(--ds-fn) 15%, transparent)',
    icon: Zap,
    label: 'Functional',
  },
  cls: {
    accent: 'var(--ds-cls)',
    wash: 'color-mix(in srgb, var(--ds-cls) 7%, var(--ds-card))',
    text: 'var(--ds-cls-text)',
    border: 'color-mix(in srgb, var(--ds-cls) 24%, var(--ds-line))',
    pillBg: 'color-mix(in srgb, var(--ds-cls) 14%, transparent)',
    icon: Layers,
    label: 'Class-Based',
  },
  bun: {
    accent: 'var(--ds-bun)',
    wash: 'color-mix(in srgb, var(--ds-bun) 7%, var(--ds-card))',
    text: 'var(--ds-bun-text)',
    border: 'color-mix(in srgb, var(--ds-bun) 24%, var(--ds-line))',
    pillBg: 'color-mix(in srgb, var(--ds-bun) 14%, transparent)',
    icon: Cpu,
    label: 'Runtime',
  },
  ok: {
    accent: 'var(--ds-ok)',
    wash: 'color-mix(in srgb, var(--ds-ok) 7%, var(--ds-card))',
    text: 'var(--ds-ok-text)',
    border: 'color-mix(in srgb, var(--ds-ok) 25%, var(--ds-line))',
    pillBg: 'color-mix(in srgb, var(--ds-ok) 15%, transparent)',
    icon: CheckCircle2,
    label: 'Recommended',
  },
  warn: {
    accent: 'var(--ds-warn)',
    wash: 'color-mix(in srgb, var(--ds-warn) 7.5%, var(--ds-card))',
    text: 'var(--ds-warn-text)',
    border: 'color-mix(in srgb, var(--ds-warn) 26%, var(--ds-line))',
    pillBg: 'color-mix(in srgb, var(--ds-warn) 16%, transparent)',
    icon: AlertTriangle,
    label: 'Caution',
  },
  err: {
    accent: 'var(--ds-err)',
    wash: 'color-mix(in srgb, var(--ds-err) 6.5%, var(--ds-card))',
    text: 'var(--ds-err-text)',
    border: 'color-mix(in srgb, var(--ds-err) 25%, var(--ds-line))',
    pillBg: 'color-mix(in srgb, var(--ds-err) 14%, transparent)',
    icon: ShieldAlert,
    label: 'Critical',
  },
  info: {
    accent: 'var(--ds-info)',
    wash: 'color-mix(in srgb, var(--ds-info) 6.5%, var(--ds-card))',
    text: 'var(--ds-info-text)',
    border: 'color-mix(in srgb, var(--ds-info) 24%, var(--ds-line))',
    pillBg: 'color-mix(in srgb, var(--ds-info) 14%, transparent)',
    icon: Info,
    label: 'Note',
  },
};

const VERDICT_STYLES: Readonly<
  Record<
    DecisionVerdict,
    {
      readonly tone: VisualBlockTone;
      readonly pill: string;
      readonly icon: LucideIcon;
    }
  >
> = {
  use: { tone: 'ok', pill: 'Use when', icon: CheckCircle2 },
  avoid: { tone: 'warn', pill: 'Avoid when', icon: AlertTriangle },
  alt: { tone: 'info', pill: 'Choose when', icon: ArrowRightLeft },
};

const TRADEOFF_STYLES: Readonly<
  Record<TradeoffKind, { readonly tone: VisualBlockTone; readonly label: string }>
> = {
  benefits: { tone: 'ok', label: 'Benefits' },
  costs: { tone: 'warn', label: 'Costs' },
  alternatives: { tone: 'info', label: 'Alternatives' },
  chosen: { tone: 'fn', label: 'Why NextRush chose this' },
};

function pastelVars(style: ToneStyle): CSSProperties {
  return {
    ['--ds-pastel-bg' as string]: style.wash,
    ['--ds-pastel-ring' as string]: style.border,
    ['--ds-pastel-accent' as string]: style.accent,
    ['--ds-pastel-glow' as string]: `color-mix(in srgb, ${style.accent} 22%, transparent)`,
  };
}

const BODY_PROSE_CLASS =
  'text-[14px] leading-relaxed text-[var(--ds-fg-secondary)] [&_a]:font-medium [&_a]:text-[var(--ds-link)] [&_a]:underline [&_a]:decoration-[color-mix(in_srgb,var(--ds-link)_40%,transparent)] [&_a]:underline-offset-2 [&_code]:rounded-md [&_code]:border [&_code]:border-[var(--ds-line-subtle)] [&_code]:bg-[color-mix(in_srgb,var(--ds-code)_72%,transparent)] [&_code]:px-1.5 [&_code]:py-[1px] [&_code]:font-mono [&_code]:text-[0.82em] [&_code]:font-medium [&_code]:text-[var(--ds-fg)] [&_p]:m-0 [&_p+p]:mt-2 [&_strong]:font-semibold [&_strong]:text-[var(--ds-fg)]';

export function CheckListCard({
  tone = 'ok',
  pill,
  cols = 1,
  children,
}: {
  readonly tone?: VisualBlockTone;
  readonly pill?: string;
  readonly cols?: 1 | 2;
  readonly children: ReactNode;
}) {
  const style = TONE_STYLES[tone] ?? TONE_STYLES.ok;

  return (
    <section
      className="not-prose ds-pastel-card my-5 px-5 py-4"
      style={pastelVars(style)}
    >
      {pill ? (
        <span
          className="mb-3 inline-flex items-center rounded-md px-2.5 py-0.5 font-sans text-[11px] font-bold uppercase tracking-[0.05em]"
          style={{ backgroundColor: style.pillBg, color: style.text }}
        >
          {pill}
        </span>
      ) : null}
      <div className={cols === 2 ? 'grid gap-3 sm:grid-cols-2' : 'space-y-2.5'}>{children}</div>
    </section>
  );
}

export function CheckItem({
  tone = 'ok',
  icon = 'check',
  children,
}: {
  readonly tone?: VisualBlockTone;
  readonly icon?: 'check' | 'alert';
  readonly children: ReactNode;
}) {
  const style = TONE_STYLES[tone] ?? TONE_STYLES.ok;

  return (
    <div className="flex items-start gap-2.5">
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full"
        style={{ backgroundColor: style.pillBg, color: style.text }}
      >
        {icon === 'alert' ? (
          <span className="text-[11px] font-bold leading-none">!</span>
        ) : (
          <Check className="size-3" strokeWidth={2.75} />
        )}
      </span>
      <div className={`min-w-0 flex-1 ${BODY_PROSE_CLASS}`}>{children}</div>
    </div>
  );
}

export function TradeoffGrid({ children }: { readonly children: ReactNode }) {
  return <div className="not-prose my-5 grid gap-3.5 sm:grid-cols-2">{children}</div>;
}

export function TradeoffCard({
  kind,
  label,
  children,
}: {
  readonly kind: TradeoffKind;
  readonly label?: string;
  readonly children: ReactNode;
}) {
  const cfg = TRADEOFF_STYLES[kind] ?? TRADEOFF_STYLES.benefits;
  const style = TONE_STYLES[cfg.tone];

  return (
    <article
      className="ds-pastel-card ds-pastel-card-lift flex min-w-0 flex-col px-5 py-4"
      style={pastelVars(style)}
    >
      <span
        className="mb-3 w-fit rounded-md px-2.5 py-0.5 font-sans text-[11px] font-bold uppercase tracking-[0.05em]"
        style={{ backgroundColor: style.pillBg, color: style.text }}
      >
        {label ?? cfg.label}
      </span>
      <div className={`flex-1 space-y-2.5 ${BODY_PROSE_CLASS}`}>{children}</div>
    </article>
  );
}

function estimateTextLength(node: ReactNode): number {
  if (typeof node === 'string') return node.replace(/\s+/g, ' ').trim().length;
  if (typeof node === 'number') return String(node).length;
  if (!node || typeof node === 'boolean') return 0;
  if (Array.isArray(node)) {
    let total = 0;
    for (const child of node) {
      total += estimateTextLength(child);
    }
    return total;
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return estimateTextLength(node.props.children);
  }
  return 0;
}

function resolveCardCols(requestedCols: 2 | 3 | 4 | 5, children: ReactNode): 2 | 3 {
  if (requestedCols === 2 || requestedCols === 4) return 2;

  const lengths: number[] = [];
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    lengths.push(estimateTextLength(child.props.children));
  }

  if (lengths.length === 0) return 3;
  const maxLen = Math.max(...lengths);
  const avgLen = lengths.reduce((sum, len) => sum + len, 0) / lengths.length;

  return maxLen > 120 || avgLen > 95 ? 2 : 3;
}

export function ConceptCards({
  cols = 2,
  children,
}: {
  readonly cols?: 2 | 3;
  readonly children: ReactNode;
}) {
  const resolvedCols = resolveCardCols(cols, children);
  const gridClass =
    resolvedCols === 3
      ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'
      : 'grid gap-4 sm:grid-cols-2';

  return <div className={`not-prose my-5 ${gridClass}`}>{children}</div>;
}

export function ConceptCard({
  title,
  tone = 'info',
  badge,
  code,
  children,
}: {
  readonly title: string;
  readonly tone?: VisualBlockTone;
  readonly badge?: string;
  readonly code?: string;
  readonly children: ReactNode;
}) {
  const style = TONE_STYLES[tone] ?? TONE_STYLES.info;
  const Icon = style.icon;
  const chip = badge ?? code;

  return (
    <article
      className="ds-pastel-card ds-pastel-card-lift flex min-w-0 flex-col px-4 py-3.5"
      style={pastelVars(style)}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: style.pillBg, color: style.text }}
            aria-hidden="true"
          >
            <Icon className="size-3.5" />
          </span>
          <h4 className="m-0 min-w-0 text-[14.5px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ds-fg)]">
            {title}
          </h4>
        </div>

        {chip ? (
          <span
            className="shrink-0 rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold leading-tight"
            style={{ backgroundColor: style.pillBg, color: style.text }}
          >
            {chip}
          </span>
        ) : null}
      </div>

      <div className={`flex-1 ${BODY_PROSE_CLASS}`}>{children}</div>
    </article>
  );
}

export function StepFlow({
  cols = 3,
  label = 'Process steps',
  children,
}: {
  readonly cols?: 2 | 3 | 4 | 5;
  readonly label?: string;
  readonly children: ReactNode;
}) {
  const resolvedCols = resolveCardCols(cols, children);
  const gridClass =
    resolvedCols === 2
      ? 'grid gap-4 sm:grid-cols-2 [&>li:nth-child(2n)>[data-flow-chevron]]:hidden'
      : 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3 [&>li:nth-child(3n)>[data-flow-chevron]]:hidden';

  return (
    <ol
      aria-label={label}
      data-cols={resolvedCols}
      className={`group/flow not-prose my-5 ml-0 mr-0 list-none p-0 ${gridClass}`}
      style={{ padding: 0, marginInline: 0 }}
    >
      {children}
    </ol>
  );
}

export function StepFlowItem({
  step,
  title,
  tone = 'bun',
  children,
}: {
  readonly step: string;
  readonly title: string;
  readonly tone?: VisualBlockTone;
  readonly children: ReactNode;
}) {
  const style = TONE_STYLES[tone] ?? TONE_STYLES.bun;

  return (
    <li className="group/step relative flex min-w-0 flex-col">
      <div
        className="ds-pastel-card ds-pastel-card-lift flex h-full min-w-0 flex-col px-4 py-3.5"
        style={pastelVars(style)}
      >
        <div className="mb-2 flex items-center gap-2.5">
          <span
            className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold tabular-nums leading-none"
            style={{ backgroundColor: style.pillBg, color: style.text }}
          >
            {step}
          </span>
          <h4 className="m-0 min-w-0 text-[14.5px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ds-fg)]">
            {title}
          </h4>
        </div>

        <div className={`flex-1 ${BODY_PROSE_CLASS}`}>{children}</div>
      </div>

      <span
        aria-hidden="true"
        data-flow-chevron=""
        className="pointer-events-none absolute -right-4 top-1/2 hidden -translate-y-1/2 items-center justify-center text-[var(--ds-fg-muted)] group-last/step:hidden group-data-[cols=2]/flow:sm:flex group-data-[cols=3]/flow:lg:flex"
      >
        <ChevronRight className="size-4" />
      </span>
    </li>
  );
}

export function DecisionCards({
  cols = 2,
  variant = 'stack',
  children,
}: {
  readonly cols?: 2 | 3;
  readonly variant?: DecisionLayoutVariant;
  readonly children: ReactNode;
}) {
  const layoutClass =
    variant === 'grid'
      ? cols === 3
        ? 'grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3'
        : 'grid gap-3.5 sm:grid-cols-2'
      : 'flex flex-col gap-3.5';

  return (
    <div
      data-variant={variant}
      className={`group/decision not-prose my-5 ${layoutClass}`}
    >
      {children}
    </div>
  );
}

export function DecisionCard({
  verdict = 'use',
  title,
  pillLabel,
  bestFor,
  children,
}: {
  readonly verdict?: DecisionVerdict;
  readonly title?: string;
  readonly pillLabel?: string;
  readonly bestFor?: string;
  readonly children: ReactNode;
}) {
  const verdictMeta = VERDICT_STYLES[verdict] ?? VERDICT_STYLES.use;
  const style = TONE_STYLES[verdictMeta.tone];

  return (
    <article
      className="ds-pastel-card ds-pastel-card-lift flex min-w-0 flex-col px-5 py-4"
      style={pastelVars(style)}
    >
      <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
        <span
          className="inline-flex items-center rounded-md px-2.5 py-0.5 font-sans text-[11px] font-bold uppercase tracking-[0.05em]"
          style={{ backgroundColor: style.pillBg, color: style.text }}
        >
          {pillLabel ?? verdictMeta.pill}
        </span>

        {bestFor ? (
          <span className="text-[12px] font-medium text-[var(--ds-fg-muted)]">{bestFor}</span>
        ) : null}
      </div>

      {title ? (
        <h4 className="m-0 mb-1.5 text-[14.5px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ds-fg)]">
          {title}
        </h4>
      ) : null}

      <div className={`flex-1 space-y-2 ${BODY_PROSE_CLASS}`}>{children}</div>
    </article>
  );
}

export function DisclosureList({
  label = 'Common mistakes',
  children,
}: {
  readonly label?: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={label} className="not-prose my-5 flex flex-col gap-2.5">
      {children}
    </section>
  );
}

export function DisclosureItem({
  title,
  tone = 'info',
  defaultOpen = false,
  children,
}: {
  readonly title: string;
  readonly tone?: DisclosureTone;
  readonly defaultOpen?: boolean;
  readonly children: ReactNode;
}) {
  const style = TONE_STYLES[tone] ?? TONE_STYLES.info;
  const Icon = style.icon;

  return (
    <details
      open={defaultOpen || undefined}
      className="group/disc ds-pastel-card ds-pastel-card-lift overflow-hidden"
      style={{
        ['--ds-pastel-bg' as string]: 'var(--ds-card)',
        ['--ds-pastel-ring' as string]: 'var(--ds-line)',
        ['--ds-pastel-accent' as string]: style.accent,
        ['--ds-pastel-glow' as string]: style.wash,
      }}
    >
      <summary className="ds-focus flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold leading-snug text-[var(--ds-fg)] transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ds-page)_60%,transparent)] [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: style.pillBg, color: style.text }}
            aria-hidden="true"
          >
            <Icon className="size-3.5" />
          </span>
          <span className="min-w-0 text-left">{title}</span>
        </span>

        <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--ds-fg-muted)]">
          <span className="group-open/disc:hidden">Expand</span>
          <span className="hidden group-open/disc:inline">Collapse</span>
          <ChevronDown
            className="size-4 shrink-0 text-[var(--ds-fg-subtle)] transition-transform duration-150 group-open/disc:rotate-180"
            aria-hidden="true"
          />
        </span>
      </summary>

      <div className={`border-t border-[var(--ds-line-subtle)] px-4 py-3.5 ${BODY_PROSE_CLASS}`}>
        {children}
      </div>
    </details>
  );
}

import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, History, Info, ShieldAlert, Sparkles } from 'lucide-react';

import type { ReactNode } from 'react';

export function TutorialProgress({
  title = 'Task API Tutorial',
  part,
  total = 3,
  label,
}: {
  title?: string;

  part: number;
  total?: number;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round((part / total) * 100)));
  const status =
    label ?? (part <= 0 ? `Overview · ${total} parts` : `Part ${part} of ${total}`);

  return (
    <div className="not-prose my-6">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold text-[var(--text-primary)]">{title}</p>
        <p className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">{status}</p>
      </div>
      <progress className="sr-only" value={pct} max={100} aria-label={`${title}: ${status}`} />
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--color-fd-muted)_70%,transparent)]"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-full bg-[var(--brand-solid)] transition-[width] duration-300"
          style={{ width: `${Math.max(pct, part > 0 ? 8 : 0)}%` }}
        />
      </div>
    </div>
  );
}

export function TutorialChapter({
  tagline,
  focus,
}: {
  part: number;
  total?: number;

  tagline: string;

  focus?: string[];
}) {
  return (
    <div className="not-prose -mt-2 mb-8 border-l-[3px] border-[var(--brand-solid)] bg-[color-mix(in_srgb,var(--color-fd-muted)_28%,var(--color-fd-card))] py-4 pl-5 pr-4 md:pl-6">
      <p className="max-w-2xl text-base font-medium leading-relaxed text-[var(--text-primary)] md:text-lg">
        {tagline}
      </p>
      {focus && focus.length > 0 ? (
        <ul className="mt-3 flex list-none flex-wrap gap-2 p-0">
          {focus.map((item) => (
            <li
              key={item}
              className="rounded-md bg-[var(--color-fd-card)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--color-fd-border)_80%,transparent)]"
            >
              {item}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function TutorialPipeline({
  steps,
  active,
  unlocked,
  label,
}: {
  steps: string[];

  active?: number;

  unlocked?: number;
  label?: string;
}) {
  const lastUnlocked = unlocked ?? steps.length - 1;

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
        {steps.map((step, i) => {
          const isActive = active !== undefined && i === active;
          const isFuture = i > lastUnlocked;

          return (
            <li key={`${step}-${i}`} className="flex items-center gap-1.5">
              <span
                className={
                  isActive
                    ? 'rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-1.5 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)]'
                    : isFuture
                      ? 'rounded-full bg-transparent px-3 py-1.5 text-sm font-medium text-[var(--text-muted)] ring-1 ring-dashed ring-[var(--color-fd-border)]'
                      : 'rounded-full bg-[var(--color-fd-card)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)]'
                }
                aria-current={isActive ? 'step' : undefined}
              >
                {isActive ? (
                  <span className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" aria-label="new in this part" />
                ) : null}
                {step}
              </span>
              {i < steps.length - 1 ? (
                <span
                  className={isFuture ? 'text-[var(--text-subtle)]' : 'text-[var(--text-secondary)]'}
                  aria-hidden
                >
                  →
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ApiDemo({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-6 overflow-hidden rounded-xl bg-[var(--color-fd-card)] ring-1 ring-[color-mix(in_srgb,var(--color-fd-border)_75%,transparent)]">
      <div className="flex items-center justify-between gap-3 bg-[color-mix(in_srgb,var(--color-fd-muted)_40%,var(--color-fd-card))] px-4 py-2.5">
        <span className="text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
          Task API · live shape
        </span>
        <span className="font-mono text-xs text-[var(--text-secondary)]">localhost:8080</span>
      </div>
      <ul className="divide-y divide-[color-mix(in_srgb,var(--color-fd-border)_65%,transparent)]">
        {children}
      </ul>
    </div>
  );
}

export function ApiDemoRow({
  method,
  path,
  status,
  statusLabel,
  body,
}: {
  method: string;
  path: string;
  status: string;
  statusLabel?: string;
  body?: string;
}) {
  const methodColor =
    method === 'POST'
      ? 'text-[var(--accent-success-fg)]'
      : method === 'DELETE'
        ? 'text-[var(--status-danger)]'
        : 'text-[var(--brand-link)]';

  return (
    <li className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(7.5rem,auto)_1fr_auto] sm:items-center sm:gap-4">
      <div className="flex items-center gap-2 font-mono text-sm">
        <span className={`font-semibold ${methodColor}`}>{method}</span>
        <span className="font-medium text-[var(--text-primary)]">{path}</span>
      </div>
      <p className="font-mono text-xs text-[var(--text-primary)] sm:text-sm">{body ?? '—'}</p>
      <div className="flex items-center gap-2 sm:justify-end">
        <span className="rounded-md bg-[color-mix(in_srgb,var(--color-fd-muted)_55%,transparent)] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--text-primary)]">
          {status}
        </span>
        {statusLabel ? (
          <span className="text-xs font-medium text-[var(--text-secondary)]">{statusLabel}</span>
        ) : null}
      </div>
    </li>
  );
}

export function LearningGoals({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-5">
      <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
        By the end of this part
      </p>
      <ul className="m-0 grid list-none gap-1.5 p-0 text-sm text-[var(--text-primary)] sm:grid-cols-2">
        {children}
      </ul>
    </div>
  );
}

export function LearningGoal({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span
        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)] text-[0.65rem] font-bold text-[var(--status-success-text)]"
        aria-hidden
      >
        ✓
      </span>
      <span>{children}</span>
    </li>
  );
}

export function WhatChanged({
  before,
  after,
  note,
}: {
  before: string;
  after: string;
  note?: string;
}) {
  return (
    <div className="not-prose mt-3 mb-5">
      <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
        What changed
      </p>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[color-mix(in_srgb,var(--color-fd-muted)_40%,var(--color-fd-card))] px-3 py-2.5">
          <p className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-[var(--text-secondary)]">
            <History className="size-3.5" aria-hidden />
            Before
          </p>
          <p className="mt-1 font-mono text-xs leading-relaxed text-[var(--text-primary)] sm:text-sm">
            {before}
          </p>
        </div>
        <span
          className="hidden size-8 items-center justify-center justify-self-center rounded-full bg-[var(--brand-solid)] text-[var(--on-brand)] sm:flex"
          aria-hidden
        >
          <ArrowRight className="size-4" strokeWidth={2.5} />
        </span>
        <span
          className="flex size-8 rotate-90 items-center justify-center justify-self-center rounded-full bg-[var(--brand-solid)] text-[var(--on-brand)] sm:hidden"
          aria-hidden
        >
          <ArrowRight className="size-4" strokeWidth={2.5} />
        </span>
        <div className="rounded-lg bg-[color-mix(in_srgb,var(--brand-wash)_18%,var(--color-fd-card))] px-3 py-2.5 ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_35%,transparent)]">
          <p className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-[var(--brand-link)]">
            <Sparkles className="size-3.5" aria-hidden />
            After
          </p>
          <p className="mt-1 font-mono text-xs leading-relaxed text-[var(--text-primary)] sm:text-sm">
            {after}
          </p>
        </div>
      </div>
      {note ? (
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{note}</p>
      ) : null}
    </div>
  );
}

export function WhyItWorks({
  title = 'Why it works',
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="not-prose my-4">
      <p className="mb-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
        {title}
      </p>
      <ul className="m-0 grid list-none gap-1.5 p-0 text-sm leading-relaxed text-[var(--text-secondary)]">
        {children}
      </ul>
    </div>
  );
}

export function WhyItem({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[var(--brand-solid)]" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

export function TutorialCheckpoint({
  title,
  next,
  children,
}: {
  part: number;
  title: string;
  next?: string;
  children: ReactNode;
}) {
  return (
    <div className="not-prose my-6 rounded-lg border border-[color-mix(in_srgb,var(--color-fd-border)_80%,transparent)] bg-[color-mix(in_srgb,var(--color-fd-card)_60%,transparent)] px-4 py-3.5">
      <p className="text-sm font-semibold text-[var(--text-primary)]">{title}</p>
      <ul className="mt-2 grid list-none gap-1 p-0 text-sm text-[var(--text-secondary)] sm:grid-cols-2">
        {children}
      </ul>
      {next ? (
        <p className="mt-3 text-sm text-[var(--text-primary)]">
          <span className="font-semibold text-[var(--accent-success-fg)]">Next →</span> {next}
        </p>
      ) : null}
    </div>
  );
}

export function CheckpointItem({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span
        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)] text-[0.65rem] font-bold text-[var(--status-success-text)]"
        aria-hidden
      >
        ✓
      </span>
      <span>{children}</span>
    </li>
  );
}

export function TutorialGraduation({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="not-prose my-8 rounded-2xl bg-[color-mix(in_srgb,var(--brand-wash)_12%,var(--color-fd-card))] px-5 py-6 ring-1 ring-[color-mix(in_srgb,var(--brand-link)_22%,var(--color-fd-border))] md:px-7 md:py-7">
      <p className="text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[var(--brand-link)]">
        🎉 You built it
      </p>
      <p className="mt-1 text-xl font-semibold text-[var(--text-primary)] md:text-2xl">{title}</p>
      <ul className="mt-4 grid list-none gap-2 p-0 text-sm text-[var(--text-primary)] sm:grid-cols-2 lg:grid-cols-3">
        {children}
      </ul>
    </div>
  );
}

export function GraduationItem({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span
        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)] text-[0.65rem] font-bold text-[var(--status-success-text)]"
        aria-hidden
      >
        ✓
      </span>
      <span>{children}</span>
    </li>
  );
}

export function ArchitectChallenge({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-6">
      <p className="mb-3 text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[var(--brand-link)]">
        Architect challenge
      </p>
      <ol className="m-0 grid list-none gap-3 p-0">{children}</ol>
    </div>
  );
}

export function ArchitectQuestion({
  n,
  children,
}: {
  n: number;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3 rounded-xl bg-[color-mix(in_srgb,var(--color-fd-muted)_32%,var(--color-fd-card))] px-4 py-3.5">
      <span
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--color-fd-card)] text-xs font-bold tabular-nums text-[var(--brand-link)] ring-1 ring-[color-mix(in_srgb,var(--brand-link)_25%,transparent)]"
        aria-hidden
      >
        {n}
      </span>
      <div className="m-0 text-sm leading-relaxed text-[var(--text-primary)] md:text-[0.95rem]">
        {children}
      </div>
    </li>
  );
}

export function ChallengeList({ children }: { children: ReactNode }) {
return <div className="not-prose my-5 grid gap-3 sm:grid-cols-2">{children}</div>;
}

export function Challenge({
  level,
  title,
  time,
  children,
}: {

  level: 'Starter' | 'Intermediate' | 'Advanced' | 'Expert';
  title: string;

  time?: string;
  children?: ReactNode;
}) {
  const tone: Record<typeof level, string> = {
    Starter:
      'text-[var(--accent-success-fg)] bg-[color-mix(in_srgb,var(--accent-success-fg)_10%,transparent)]',
    Intermediate:
      'text-[var(--brand-link)] bg-[color-mix(in_srgb,var(--brand-link)_10%,transparent)]',
    Advanced:
      'text-[var(--status-warning-text)] bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)]',
    Expert: 'text-[var(--learning-middleware)] bg-[color-mix(in_srgb,var(--learning-middleware)_12%,transparent)]',
  };
  const stars: Record<typeof level, number> = { Starter: 1, Intermediate: 2, Advanced: 3, Expert: 4 };

  return (
    <div className="rounded-xl bg-[color-mix(in_srgb,var(--color-fd-muted)_28%,var(--color-fd-card))] px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wider ${tone[level]}`}
        >
          <span aria-hidden>{'⭐'.repeat(stars[level])}</span>
          {level}
        </span>
        {time ? (
          <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">{time}</span>
        ) : null}
      </div>
      <p className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">{title}</p>
      {children ? (
        <div className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{children}</div>
      ) : null}
    </div>
  );

}

export function MistakeList({ children }: { children: ReactNode }) {
  return <div className="not-prose my-5 flex flex-col gap-2.5">{children}</div>;
}

function renderInlineTokens(text: string): ReactNode {
  const tokenPattern = /(NR_[A-Z0-9_]+|@[a-z0-9-]+\/[a-z0-9-]+|[a-zA-Z0-9_.]+\(\)|\/[a-zA-Z0-9_:<>.*-]+|\b(?:400|401|403|404|405|500)\b|\*\*)/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    parts.push(
      <code key={`tok-${idx++}`} className="ds-inline-code mx-0.5">
        {token}
      </code>,
    );
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function Mistake({
  severity = 'warn',
  title,
  symptom,
  cause,
  fix,
}: {
  severity?: 'warn' | 'error' | 'info';
  title: string;
  symptom: string;
  cause: string;
  fix: string;
}) {
  const Icon = severity === 'error' ? ShieldAlert : severity === 'info' ? Info : AlertTriangle;
  const tone =
    severity === 'error'
      ? {
          accent: 'var(--ds-err)',
          text: 'var(--ds-err-text)',
          wash: 'var(--ds-err-wash)',
          border: 'var(--ds-err-border)',
        }
      : severity === 'info'
        ? {
            accent: 'var(--ds-info)',
            text: 'var(--ds-info-text)',
            wash: 'var(--ds-info-wash)',
            border: 'var(--ds-info-border)',
          }
        : {
            accent: 'var(--ds-warn)',
            text: 'var(--ds-warn-text)',
            wash: 'var(--ds-warn-wash)',
            border: 'var(--ds-warn-border)',
          };

  return (
    <details
      className="group/mistake ds-pastel-card ds-pastel-card-lift overflow-hidden open:border-[color-mix(in_srgb,var(--ds-pastel-accent)_40%,var(--ds-line))]"
      style={{
        ['--ds-pastel-bg' as string]: 'var(--ds-card)',
        ['--ds-pastel-ring' as string]: 'var(--ds-line)',
        ['--ds-pastel-accent' as string]: tone.accent,
        ['--ds-pastel-glow' as string]: tone.wash,
      }}
    >
      <summary className="ds-focus flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold leading-snug text-[var(--ds-fg)] transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ds-page)_65%,transparent)] [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-full transition-transform duration-150 group-open/mistake:scale-105"
            style={{ backgroundColor: tone.wash, color: tone.text }}
            aria-hidden="true"
          >
            <Icon className="size-3.5" />
          </span>
          <span className="min-w-0 text-left">{title}</span>
        </span>

        <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--ds-fg-muted)]">
          <span className="group-open/mistake:hidden">Expand</span>
          <span className="hidden group-open/mistake:inline">Collapse</span>
          <ChevronDown
            className="size-4 shrink-0 text-[var(--ds-fg-subtle)] transition-transform duration-200 group-open/mistake:rotate-180"
            aria-hidden="true"
          />
        </span>
      </summary>
      <div className="ds-mistake-body space-y-3 border-t border-[var(--ds-line-subtle)] bg-[color-mix(in_srgb,var(--ds-page)_45%,var(--ds-card))] px-4 py-3.5 text-sm leading-relaxed">
        <dl className="m-0 grid gap-2.5 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3 py-2.5">
            <dt className="mb-1 inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.05em]" style={{ color: tone.text }}>
              <span className="size-1.5 rounded-full" style={{ backgroundColor: tone.accent }} aria-hidden="true" />
              Symptom
            </dt>
            <dd className="m-0 text-[13.5px] leading-relaxed text-[var(--ds-fg-secondary)]">
              {renderInlineTokens(symptom)}
            </dd>
          </div>
          <div className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3 py-2.5">
            <dt className="mb-1 inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.05em] text-[var(--ds-fg-muted)]">
              <span className="size-1.5 rounded-full bg-[var(--ds-fg-subtle)]" aria-hidden="true" />
              Cause
            </dt>
            <dd className="m-0 text-[13.5px] leading-relaxed text-[var(--ds-fg-secondary)]">
              {renderInlineTokens(cause)}
            </dd>
          </div>
        </dl>
        <p
          className="m-0 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13.5px] leading-relaxed"
          style={{
            backgroundColor: 'var(--ds-ok-wash)',
            borderColor: 'var(--ds-ok-border)',
            color: 'var(--ds-ok-text)',
          }}
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-mono text-[11px] font-bold uppercase tracking-[0.05em]">Fix</strong>{' '}
            <span className="text-[var(--ds-fg)]">{renderInlineTokens(fix)}</span>
          </span>
        </p>
      </div>
    </details>
  );
}

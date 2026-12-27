'use client';

import { Check, Copy, ShieldCheck, XCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';

export interface PatternPane {
  readonly label: string;
  readonly filename?: string;
  readonly code: string;
  readonly consequence: string;
}

export function PatternCompare({
  title,
  track,
  avoid,
  use: recommended,
  copyAvoid = false,
}: {
  readonly title: string;
  readonly track?: 'fn' | 'cls' | 'shared';
  readonly avoid: PatternPane;
  readonly use: PatternPane;
  readonly copyAvoid?: boolean;
}) {
  const [copiedPane, setCopiedPane] = useState<'use' | 'avoid' | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const copyCode = useCallback((pane: 'use' | 'avoid', code: string) => {
    void navigator.clipboard?.writeText(code).catch(() => undefined);
    setCopiedPane(pane);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopiedPane(null), 1600);
  }, []);

  const trackBadge =
    track === 'fn'
      ? {
          text: 'ƒ Functional',
          bg: 'var(--ds-fn-wash)',
          fg: 'var(--ds-fn-text)',
          bd: 'var(--ds-fn-border)',
        }
      : track === 'cls'
        ? {
            text: '@ Class-Based',
            bg: 'var(--ds-cls-wash)',
            fg: 'var(--ds-cls-text)',
            bd: 'var(--ds-cls-border)',
          }
        : track === 'shared'
          ? {
              text: 'Shared Core',
              bg: 'var(--ds-bun-wash)',
              fg: 'var(--ds-bun-text)',
              bd: 'var(--ds-bun-border)',
            }
          : null;

  const renderPane = (kind: 'avoid' | 'use', pane: PatternPane) => {
    const isUse = kind === 'use';
    const allowCopy = isUse || copyAvoid;
    const copied = copiedPane === kind;
    const lines = pane.code.trimEnd().split('\n');
    const accent = isUse ? 'var(--ds-ok)' : 'var(--ds-err)';
    const badgeBg = isUse ? 'var(--ds-ok-wash)' : 'var(--ds-err-wash)';
    const badgeFg = isUse ? 'var(--ds-ok-text)' : 'var(--ds-err-text)';
    const ring = isUse
      ? 'color-mix(in srgb, var(--ds-ok) 28%, var(--ds-line))'
      : 'color-mix(in srgb, var(--ds-err) 26%, var(--ds-line))';
    const headerBg = isUse
      ? 'color-mix(in srgb, var(--ds-ok) 7%, var(--ds-card))'
      : 'color-mix(in srgb, var(--ds-err) 6.5%, var(--ds-card))';
    const lineTint = isUse
      ? 'color-mix(in srgb, var(--ds-ok) 5%, transparent)'
      : 'color-mix(in srgb, var(--ds-err) 5.5%, transparent)';

    return (
      <article
        className="ds-pastel-card ds-pastel-card-lift flex min-w-0 flex-col overflow-hidden"
        style={{
          ['--ds-pastel-bg' as string]: 'var(--ds-card)',
          ['--ds-pastel-ring' as string]: ring,
          ['--ds-pastel-accent' as string]: accent,
          ['--ds-pastel-glow' as string]: `color-mix(in srgb, ${accent} 18%, transparent)`,
        }}
      >
        <div
          className="space-y-2 border-b border-[var(--ds-line-subtle)] px-4 py-3"
          style={{ backgroundColor: headerBg }}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-0.5 font-sans text-[11px] font-bold uppercase tracking-[0.04em] leading-tight"
              style={{ backgroundColor: badgeBg, color: badgeFg }}
            >
              {isUse ? (
                <ShieldCheck className="size-3.5" aria-hidden="true" />
              ) : (
                <XCircle className="size-3.5" aria-hidden="true" />
              )}
              {isUse ? 'Use' : 'Avoid'}
            </span>

            <div className="flex min-w-0 items-center gap-2">
              {pane.filename ? (
                <span className="truncate font-mono text-[11px] text-[var(--ds-fg-muted)]">
                  {pane.filename}
                </span>
              ) : null}
              {allowCopy ? (
                <button
                  type="button"
                  onClick={() => copyCode(kind, pane.code)}
                  aria-label={`Copy ${isUse ? 'recommended' : 'avoid'} snippet`}
                  className="ds-focus inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] transition-colors hover:border-[var(--ds-line-strong)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
                >
                  {copied ? (
                    <Check className="size-3 text-[var(--ds-ok-text)]" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3" aria-hidden="true" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              ) : null}
            </div>
          </div>

          <p className="m-0 text-[13.5px] font-semibold leading-snug tracking-[-0.01em] text-[var(--ds-fg)]">
            {pane.label}
          </p>
        </div>

        <div className="ds-thin-scroll flex-1 overflow-x-auto bg-[var(--ds-card)] py-3 font-mono text-[12.5px] leading-6 dark:bg-[var(--ds-code)]">
          {lines.map((line, i) => (
            <div
              key={`${kind}-${i}`}
              className="flex min-w-max items-start gap-2.5 px-3.5 py-[1px]"
              style={{
                backgroundColor: lineTint,
                boxShadow: `inset 2px 0 0 ${accent}`,
              }}
            >
              <span
                className="w-3 shrink-0 select-none text-center text-[11.5px] font-bold leading-6"
                style={{ color: badgeFg }}
                aria-hidden="true"
              >
                {isUse ? '+' : '-'}
              </span>
              <code className="whitespace-pre pr-4">
                <HighlightedLine text={line || ' '} />
              </code>
            </div>
          ))}
        </div>

        <div className="space-y-1.5 border-t border-[var(--ds-line-subtle)] bg-[color-mix(in_srgb,var(--ds-page)_60%,var(--ds-card))] px-4 py-3 text-[12.5px] leading-relaxed text-[var(--ds-fg-secondary)]">
          <span
            className="inline-flex rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.05em] leading-none"
            style={{ backgroundColor: badgeBg, color: badgeFg }}
          >
            {isUse ? 'Result' : 'Failure mode'}
          </span>
          <p className="m-0">{pane.consequence}</p>
        </div>
      </article>
    );
  };

  return (
    <section className="not-prose my-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[15px] font-semibold tracking-[-0.012em] text-[var(--ds-fg)]">
          {title}
        </h3>
        {trackBadge ? (
          <span
            className="rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold"
            style={{
              backgroundColor: trackBadge.bg,
              color: trackBadge.fg,
              borderColor: trackBadge.bd,
            }}
          >
            {trackBadge.text}
          </span>
        ) : null}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {renderPane('avoid', avoid)}
        {renderPane('use', recommended)}
      </div>

      <span className="sr-only" aria-live="polite">
        {copiedPane ? 'Code example copied to clipboard.' : ''}
      </span>
    </section>
  );
}

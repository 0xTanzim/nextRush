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
    const railColor = isUse ? 'var(--ds-ok)' : 'var(--ds-err)';
    const badgeBg = isUse ? 'var(--ds-ok-wash)' : 'var(--ds-err-wash)';
    const badgeFg = isUse ? 'var(--ds-ok-text)' : 'var(--ds-err-text)';

    return (
      <div
        className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
        style={{ borderTopWidth: '3px', borderTopColor: railColor }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold"
              style={{ backgroundColor: badgeBg, color: badgeFg }}
            >
              {isUse ? (
                <ShieldCheck className="size-3.5" aria-hidden="true" />
              ) : (
                <XCircle className="size-3.5" aria-hidden="true" />
              )}
              {isUse ? 'Use' : 'Avoid'}
            </span>
            <span className="text-xs font-semibold text-[var(--ds-fg)]">{pane.label}</span>
          </div>

          <div className="flex items-center gap-2">
            {pane.filename ? (
              <span className="font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
                {pane.filename}
              </span>
            ) : null}
            {allowCopy ? (
              <button
                type="button"
                onClick={() => copyCode(kind, pane.code)}
                aria-label={`Copy ${isUse ? 'recommended' : 'avoid'} snippet`}
                className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)]"
              >
                {copied ? (
                  <Check className="size-3 text-[var(--ds-ok-text)]" aria-hidden="true" />
                ) : (
                  <Copy className="size-3" aria-hidden="true" />
                )}
                {copied ? 'Copied' : 'Copy'}
              </button>
            ) : (
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                Copy disabled
              </span>
            )}
          </div>
        </div>

        <div className="ds-thin-scroll flex-1 overflow-x-auto bg-[var(--ds-code)] py-2.5 font-mono text-xs leading-6">
          {lines.map((line, i) => (
            <div
              key={`${kind}-${i}`}
              className="flex min-w-max items-center gap-2.5 px-3.5"
              style={{
                backgroundColor: isUse ? 'transparent' : 'var(--ds-err-wash)',
              }}
            >
              <span
                className="w-3 shrink-0 select-none text-center text-[11px] font-bold"
                style={{ color: badgeFg }}
                aria-hidden="true"
              >
                {isUse ? '+' : '-'}
              </span>
              <code className="whitespace-pre pr-3">
                <HighlightedLine text={line || ' '} />
              </code>
            </div>
          ))}
        </div>

        <div className="border-t border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          <strong className="mr-1.5 font-mono text-[10.5px] uppercase tracking-wider" style={{ color: badgeFg }}>
            {isUse ? 'Result.' : 'Failure mode.'}
          </strong>
          {pane.consequence}
        </div>
      </div>
    );
  };

  return (
    <div className="not-prose my-5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tracking-tight text-[var(--ds-fg)]">{title}</h3>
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

      <div className="grid gap-3.5 md:grid-cols-2">
        {renderPane('avoid', avoid)}
        {renderPane('use', recommended)}
      </div>

      <span className="sr-only" aria-live="polite">
        {copiedPane ? 'Code example copied to clipboard.' : ''}
      </span>
    </div>
  );
}

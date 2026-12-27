'use client';

import { type KeyboardEvent, useRef, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';

export interface AnatomyCallout {
  readonly id: string;
  readonly pin: number;
  readonly line: number;
  readonly title: string;
  readonly detail: string;
  readonly badge?: string;
}

export function AnatomyCanvas({
  title,
  filename,
  lines,
  callouts,
  track,
}: {
  readonly title: string;
  readonly filename: string;
  readonly lines: readonly string[];
  readonly callouts: readonly AnatomyCallout[];
  readonly track?: 'fn' | 'cls' | 'shared';
}) {
  const [activePin, setActivePin] = useState<number | null>(callouts[0]?.pin ?? null);
  const pinRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());

  const byLine = new Map<number, AnatomyCallout>();
  for (const callout of callouts) {
    byLine.set(callout.line, callout);
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % callouts.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + callouts.length) % callouts.length;
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setActivePin(null);
      return;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextPin = callouts[nextIndex]?.pin ?? null;
    setActivePin(nextPin);
    if (nextPin !== null) {
      pinRefs.current.get(nextPin)?.focus();
    }
  };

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
        : null;

  return (
    <div className="not-prose my-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold text-[var(--ds-fg)]">{title}</h3>
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--ds-fg-muted)]">
            <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
              TS
            </span>
            <span>{filename}</span>
          </span>
        </div>
        {trackBadge ? (
          <span
            className="rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold"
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

      <div className="grid min-w-0 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.95fr)]">
        <div className="ds-thin-scroll flex flex-col justify-center overflow-x-auto border-b border-[var(--ds-line-subtle)] bg-[var(--ds-card)] py-3 font-mono text-xs leading-7 lg:border-b-0 lg:border-r">
          {lines.map((text, idx) => {
            const lineNum = idx + 1;
            const callout = byLine.get(lineNum);
            const isSelected = callout !== undefined && activePin === callout.pin;
            const calloutIndex = callout
              ? callouts.findIndex((c) => c.pin === callout.pin)
              : -1;

            return (
              <div
                key={`anat-${lineNum}`}
                className={`flex min-w-max items-center gap-2.5 px-3.5 transition-colors ${isSelected ? 'ds-code-line-active' : ''}`}
              >
                <span
                  className="w-6 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2.5 text-right text-[10.5px] tabular-nums"
                  style={{
                    color: isSelected ? 'var(--ds-fn-text)' : 'var(--ds-fg-subtle)',
                    fontWeight: isSelected ? 700 : 400,
                  }}
                >
                  {lineNum}
                </span>
                <div className="w-7 shrink-0">
                  {callout ? (
                    <button
                      ref={(el) => {
                        pinRefs.current.set(callout.pin, el);
                      }}
                      type="button"
                      aria-label={`Callout ${callout.pin}: ${callout.title}`}
                      aria-pressed={isSelected}
                      onClick={() => setActivePin(callout.pin)}
                      onKeyDown={(e) => handleKeyDown(e, calloutIndex)}
                      className="ds-focus inline-flex size-6 cursor-pointer items-center justify-center rounded-full border font-mono text-[11px] font-bold transition-colors"
                      style={{
                        borderColor: isSelected ? 'var(--ds-brand-solid)' : 'var(--ds-line-strong)',
                        backgroundColor: isSelected ? 'var(--ds-brand-solid)' : 'var(--ds-card)',
                        color: isSelected ? 'var(--ds-on-brand)' : 'var(--ds-fg)',
                      }}
                    >
                      {callout.pin}
                    </button>
                  ) : null}
                </div>
                <code className="whitespace-pre pr-4">
                  <HighlightedLine text={text || ' '} />
                </code>
              </div>
            );
          })}
        </div>

        <ol className="m-0 list-none divide-y divide-[var(--ds-line-subtle)] bg-[var(--ds-card)] p-0">
          {callouts.map((callout, idx) => {
            const isSelected = activePin === callout.pin;
            return (
              <li key={callout.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setActivePin(callout.pin)}
                  onKeyDown={(e) => handleKeyDown(e, idx)}
                  className="ds-focus relative flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--ds-elevated)]"
                  style={{
                    backgroundColor: isSelected ? 'var(--ds-fn-wash)' : 'transparent',
                    boxShadow: isSelected ? 'inset 3px 0 0 var(--ds-brand-solid)' : 'none',
                  }}
                >
                  <span
                    className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-bold"
                    style={{
                      borderColor: isSelected ? 'var(--ds-brand-solid)' : 'var(--ds-line)',
                      backgroundColor: isSelected ? 'var(--ds-brand-solid)' : 'var(--ds-page)',
                      color: isSelected ? 'var(--ds-on-brand)' : 'var(--ds-fg)',
                    }}
                  >
                    {callout.pin}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--ds-fg)]">
                        {callout.title}
                      </span>
                      {callout.badge ? (
                        <span className="rounded border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ds-fg-muted)]">
                          {callout.badge}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                      {callout.detail}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

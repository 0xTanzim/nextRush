'use client';

import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { HighlightedLine } from './syntax-tokens';

export type StageTone = 'ok' | 'err' | 'warn' | 'bun' | 'fn' | 'cls' | 'neutral';

export interface TraceTelemetryField {
  readonly label: string;
  readonly value: string;
  readonly tone?: StageTone;
}

export interface StageCodeLine {
  readonly n: number;
  readonly text: string;
  readonly clickable?: boolean;
}

const SPEEDS = [0.5, 1, 2] as const;

function toneColor(tone?: StageTone): string {
  switch (tone) {
    case 'ok':
      return 'var(--ds-ok-text)';
    case 'err':
      return 'var(--ds-err-text)';
    case 'warn':
      return 'var(--ds-warn-text)';
    case 'bun':
      return 'var(--ds-bun-text)';
    case 'fn':
      return 'var(--ds-fn-text)';
    case 'cls':
      return 'var(--ds-cls-text)';
    default:
      return 'var(--ds-fg)';
  }
}

export function VisualStage({
  ruleSummary,
  trackLabel,
  trackTone,
  stepIndex,
  totalSteps,
  stepTitle,
  stepCaption,
  statusPill,
  statusTone = 'ok',
  telemetry,
  playing,
  speed,
  onPrev,
  onNext,
  onTogglePlay,
  onReset,
  onSelectStep,
  onSpeedChange,
  controls,
  canvas,
  inspectorDetail,
  codeFile,
  codeLines,
  activeCodeLines,
  onCodeLineSelect,
  invariantText,
  invariantActionLabel,
  onInvariantAction,
  layout = 'split',
}: {
  readonly layout?: 'split' | 'stacked';
  readonly ruleSummary: string;
  readonly trackLabel: string;
  readonly trackTone: 'fn' | 'cls' | 'bun';
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly stepTitle: string;
  readonly stepCaption: string;
  readonly statusPill: string;
  readonly statusTone?: 'ok' | 'err' | 'warn' | 'bun';
  readonly telemetry: readonly TraceTelemetryField[];
  readonly playing: boolean;
  readonly speed: 0.5 | 1 | 2;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onTogglePlay: () => void;
  readonly onReset: () => void;
  readonly onSelectStep: (idx: number) => void;
  readonly onSpeedChange: (speed: 0.5 | 1 | 2) => void;
  readonly controls?: ReactNode;
  readonly canvas: ReactNode;
  readonly inspectorDetail?: ReactNode;
  readonly codeFile: string;
  readonly codeLines: readonly StageCodeLine[];
  readonly activeCodeLines: readonly number[];
  readonly onCodeLineSelect?: (lineNumber: number) => void;
  readonly invariantText?: string;
  readonly invariantActionLabel?: string;
  readonly onInvariantAction?: () => void;
}) {
  const trackStyle =
    trackTone === 'cls'
      ? { bg: 'var(--ds-cls-wash)', fg: 'var(--ds-cls-text)', bd: 'var(--ds-cls-border)' }
      : trackTone === 'bun'
        ? { bg: 'var(--ds-bun-wash)', fg: 'var(--ds-bun-text)', bd: 'var(--ds-bun-border)' }
        : { bg: 'var(--ds-fn-wash)', fg: 'var(--ds-fn-text)', bd: 'var(--ds-fn-border)' };

  const statusStyle =
    statusTone === 'err'
      ? { bg: 'var(--ds-err-wash)', fg: 'var(--ds-err-text)' }
      : statusTone === 'warn'
        ? { bg: 'var(--ds-warn-wash)', fg: 'var(--ds-warn-text)' }
        : statusTone === 'bun'
          ? { bg: 'var(--ds-bun-wash)', fg: 'var(--ds-bun-text)' }
          : { bg: 'var(--ds-ok-wash)', fg: 'var(--ds-ok-text)' };

  return (
    <div className="not-prose my-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">{ruleSummary}</p>
        <span
          className="shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold"
          style={{
            backgroundColor: trackStyle.bg,
            color: trackStyle.fg,
            borderColor: trackStyle.bd,
          }}
        >
          {trackLabel}
        </span>
      </div>

      {controls ? <div>{controls}</div> : null}

      {layout === 'stacked' ? (
        <div className="space-y-3.5">
          <div
            className="flex min-w-0 flex-col justify-start overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)] p-3 sm:p-4"
            style={{ boxShadow: 'var(--ds-inner-well)' }}
          >
            {canvas}
          </div>

          <div className="grid min-w-0 items-start gap-3.5 md:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
            <div
              aria-live="polite"
              className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-elevated)] p-3.5"
              style={{ boxShadow: 'var(--ds-shadow-l2)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--ds-fg-muted)]">
                  Step {stepIndex + 1} / {totalSteps}
                </span>
                <span
                  className="rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold"
                  style={{ backgroundColor: statusStyle.bg, color: statusStyle.fg }}
                >
                  {statusPill}
                </span>
              </div>

              <h3 className="mt-1.5 text-sm font-semibold tracking-tight text-[var(--ds-fg)]">
                {stepTitle}
              </h3>

              {telemetry.length > 0 ? (
                <dl className="mt-2.5 grid grid-cols-2 gap-1.5">
                  {telemetry.map((field) => (
                    <div
                      key={field.label}
                      className="min-w-0 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-2.5 py-1.5"
                    >
                      <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                        {field.label}
                      </dt>
                      <dd
                        className="mt-0.5 truncate font-mono text-[11.5px] font-semibold"
                        style={{ color: toneColor(field.tone) }}
                      >
                        {field.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}

              <p className="mt-2 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                {stepCaption}
              </p>

              {inspectorDetail ? <div className="mt-2.5">{inspectorDetail}</div> : null}
            </div>

            <div
              className="min-w-0 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
              style={{ boxShadow: 'var(--ds-shadow-l2)' }}
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
                    TS
                  </span>
                  <span className="truncate font-medium text-[var(--ds-fg)]">{codeFile}</span>
                </span>
                <span className="shrink-0 text-[10px] text-[var(--ds-fg-subtle)]">
                  {onCodeLineSelect ? 'Click a line to route' : 'Synced source'}
                </span>
              </div>
              <div className="ds-thin-scroll max-w-full overflow-x-auto py-2.5 font-mono text-[12px] leading-[1.7]">
                {codeLines.map((line) => {
                  const active = activeCodeLines.includes(line.n);
                  const interactive = Boolean(onCodeLineSelect && line.clickable);
                  if (interactive) {
                    return (
                      <button
                        key={`${codeFile}-${line.n}`}
                        type="button"
                        onClick={() => onCodeLineSelect?.(line.n)}
                        className={`ds-focus flex min-h-6 w-full min-w-full cursor-pointer items-center gap-3 px-3.5 text-left transition-colors hover:bg-[var(--ds-elevated)] ${active ? 'ds-code-line-active' : ''}`}
                      >
                        <span
                          className={`w-5 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2 text-right text-[10.5px] tabular-nums ${active ? 'font-semibold text-[var(--ds-fn-text)]' : 'text-[var(--ds-fg-subtle)]'}`}
                        >
                          {line.n}
                        </span>
                        <code className="whitespace-pre pr-4">
                          <HighlightedLine text={line.text || ' '} />
                        </code>
                      </button>
                    );
                  }
                  return (
                    <div
                      key={`${codeFile}-${line.n}`}
                      className={`flex w-full min-w-full items-center gap-3 px-3.5 transition-colors ${active ? 'ds-code-line-active' : ''}`}
                    >
                      <span
                        className={`w-5 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2 text-right text-[10.5px] tabular-nums ${active ? 'font-semibold text-[var(--ds-fn-text)]' : 'text-[var(--ds-fg-subtle)]'}`}
                      >
                        {line.n}
                      </span>
                      <code className="whitespace-pre pr-4">
                        <HighlightedLine text={line.text || ' '} />
                      </code>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
      <div className="grid min-w-0 items-start gap-3.5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.85fr)]">
        <div
          className="flex min-w-0 flex-col justify-start overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)] p-3 sm:p-4"
          style={{ boxShadow: 'var(--ds-inner-well)' }}
        >
          {canvas}
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <div
            aria-live="polite"
            className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-elevated)] p-3.5"
            style={{ boxShadow: 'var(--ds-shadow-l2)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--ds-fg-muted)]">
                Step {stepIndex + 1} / {totalSteps}
              </span>
              <span
                className="rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold"
                style={{ backgroundColor: statusStyle.bg, color: statusStyle.fg }}
              >
                {statusPill}
              </span>
            </div>

            <h3 className="mt-1.5 text-sm font-semibold tracking-tight text-[var(--ds-fg)]">
              {stepTitle}
            </h3>

            {telemetry.length > 0 ? (
              <dl className="mt-2.5 grid grid-cols-2 gap-1.5">
                {telemetry.map((field) => (
                  <div
                    key={field.label}
                    className="min-w-0 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-2.5 py-1.5"
                  >
                    <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                      {field.label}
                    </dt>
                    <dd
                      className="mt-0.5 truncate font-mono text-[11.5px] font-semibold"
                      style={{ color: toneColor(field.tone) }}
                    >
                      {field.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}

            <p className="mt-2 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
              {stepCaption}
            </p>

            {inspectorDetail ? <div className="mt-2.5">{inspectorDetail}</div> : null}
          </div>

          <div
            className="min-w-0 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
            style={{ boxShadow: 'var(--ds-shadow-l2)' }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
              <span className="inline-flex min-w-0 items-center gap-2">
                <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 text-[9.5px] font-bold tracking-wide text-[var(--ds-fg-secondary)]">
                  TS
                </span>
                <span className="truncate font-medium text-[var(--ds-fg)]">{codeFile}</span>
              </span>
              <span className="shrink-0 text-[10px] text-[var(--ds-fg-subtle)]">
                {onCodeLineSelect ? 'Click a line to route' : 'Synced source'}
              </span>
            </div>
            <div className="ds-thin-scroll max-w-full overflow-x-auto py-2.5 font-mono text-[12px] leading-[1.7]">
              {codeLines.map((line) => {
                const active = activeCodeLines.includes(line.n);
                const interactive = Boolean(onCodeLineSelect && line.clickable);
                if (interactive) {
                  return (
                    <button
                      key={`${codeFile}-${line.n}`}
                      type="button"
                      onClick={() => onCodeLineSelect?.(line.n)}
                      className={`ds-focus flex min-h-6 w-full min-w-full cursor-pointer items-center gap-3 px-3.5 text-left transition-colors hover:bg-[var(--ds-elevated)] ${active ? 'ds-code-line-active' : ''}`}
                    >
                      <span
                        className={`w-5 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2 text-right text-[10.5px] tabular-nums ${active ? 'font-semibold text-[var(--ds-fn-text)]' : 'text-[var(--ds-fg-subtle)]'}`}
                      >
                        {line.n}
                      </span>
                      <code className="whitespace-pre pr-4">
                        <HighlightedLine text={line.text || ' '} />
                      </code>
                    </button>
                  );
                }
                return (
                  <div
                    key={`${codeFile}-${line.n}`}
                    className={`flex w-full min-w-full items-center gap-3 px-3.5 transition-colors ${active ? 'ds-code-line-active' : ''}`}
                  >
                    <span
                      className={`w-5 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2 text-right text-[10.5px] tabular-nums ${active ? 'font-semibold text-[var(--ds-fn-text)]' : 'text-[var(--ds-fg-subtle)]'}`}
                    >
                      {line.n}
                    </span>
                    <code className="whitespace-pre pr-4">
                      <HighlightedLine text={line.text || ' '} />
                    </code>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous step"
            className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={playing ? 'Pause playback' : 'Replay from step 1'}
            className="ds-focus ds-btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold"
          >
            {playing ? (
              <Pause className="size-3.5" aria-hidden="true" />
            ) : (
              <Play className="size-3.5" aria-hidden="true" />
            )}
            {playing ? 'Pause' : stepIndex >= totalSteps - 1 ? 'Replay' : 'Play'}
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next step"
            className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onReset}
            aria-label="Reset to step 1"
            className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
          </button>
        </div>

        <fieldset className="m-0 flex items-center gap-1 border-0 p-0">
          <legend className="sr-only">Jump to step</legend>
          {Array.from({ length: totalSteps }, (_, i) => {
            const active = i === stepIndex;
            const past = i < stepIndex;
            return (
              <button
                key={`dot-${i}`}
                type="button"
                aria-label={`Jump to step ${i + 1}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => onSelectStep(i)}
                className="ds-focus inline-flex size-7 cursor-pointer items-center justify-center rounded-md"
              >
                <span
                  className="block rounded-full transition-all duration-200"
                  style={{
                    width: active ? '18px' : '7px',
                    height: '7px',
                    backgroundColor: active
                      ? 'var(--ds-brand-solid)'
                      : past
                        ? 'var(--ds-bun)'
                        : 'var(--ds-line-strong)',
                  }}
                />
              </button>
            );
          })}
        </fieldset>

        <fieldset className="m-0 flex items-center gap-1 border-0 p-0">
          <legend className="sr-only">Playback speed</legend>
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={speed === s}
              onClick={() => onSpeedChange(s)}
              className="ds-focus min-h-8 min-w-8 cursor-pointer rounded-md px-2 font-mono text-xs tabular-nums transition-colors"
              style={{
                backgroundColor: speed === s ? 'var(--ds-card)' : 'transparent',
                color: speed === s ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
              }}
            >
              {s}x
            </button>
          ))}
        </fieldset>
      </div>

      {invariantText ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3 py-2 text-xs">
          <span className="text-[var(--ds-fg-secondary)]">
            <strong className="mr-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg)]">
              Invariant.
            </strong>
            {invariantText}
          </span>
          {invariantActionLabel && onInvariantAction ? (
            <button
              type="button"
              onClick={onInvariantAction}
              className="ds-focus min-h-7 shrink-0 cursor-pointer rounded-md border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 font-mono text-[11px] font-semibold text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              {invariantActionLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

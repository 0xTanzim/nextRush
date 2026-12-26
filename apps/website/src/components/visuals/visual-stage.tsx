'use client';

import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  HelpCircle,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { HighlightedLine } from './syntax-tokens';

export type ConceptId =
  | 'trie'
  | 'onion'
  | 'sse'
  | 'di'
  | 'context'
  | 'errors'
  | 'validation'
  | 'pipeline'
  | 'runtime';

export interface ConceptMeta {
  readonly id: ConceptId;
  readonly label: string;
  readonly receipt: string;
}

export const CONCEPT_LIST: readonly ConceptMeta[] = [
  {
    id: 'trie',
    label: 'Segment Trie',
    receipt: 'Routes match folder-by-folder in O(depth); Static beats :param, and <int> gates reject early.',
  },
  {
    id: 'onion',
    label: 'Middleware Onion',
    receipt: 'Middleware runs in before await next() and unwinds out after — order decides what sees 401s.',
  },
  {
    id: 'di',
    label: 'DI Scopes',
    receipt: 'static readonly inject wires classes without reflect-metadata; Request scope disposes per call.',
  },
  {
    id: 'sse',
    label: 'SSE + AbortSignal',
    receipt: 'Clients can drop mid-stream; AbortSignal stops server work immediately and Last-Event-ID resumes.',
  },
] as const;

const VALID_CONCEPTS = new Set<ConceptId>([
  'trie',
  'onion',
  'sse',
  'di',
  'context',
  'errors',
  'validation',
  'pipeline',
  'runtime',
]);

const STORAGE_KEY = 'nextrush.mastery.v1';
const EMPTY_MASTERY: readonly ConceptId[] = [];
const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cachedParsed: readonly ConceptId[] = EMPTY_MASTERY;

function readMasterySnapshot(): readonly ConceptId[] {
  if (typeof window === 'undefined') return EMPTY_MASTERY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    if (!raw) {
      cachedParsed = EMPTY_MASTERY;
      return cachedParsed;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedParsed = EMPTY_MASTERY;
      return cachedParsed;
    }
    const valid = parsed.filter((x): x is ConceptId => typeof x === 'string' && VALID_CONCEPTS.has(x as ConceptId));
    cachedParsed = valid;
    return cachedParsed;
  } catch {
    return EMPTY_MASTERY;
  }
}

function subscribeMastery(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) cb();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

function writeMastery(next: readonly ConceptId[]) {
  if (typeof window === 'undefined') return;
  try {
    const raw = JSON.stringify(next);
    cachedRaw = raw;
    cachedParsed = next;
    window.localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    cachedParsed = next;
  }
  listeners.forEach((fn) => fn());
}

export function useConceptMastery() {
  const mastered = useSyncExternalStore(
    subscribeMastery,
    readMasterySnapshot,
    () => EMPTY_MASTERY,
  );

  const unlock = (id: ConceptId) => {
    if (mastered.includes(id)) return;
    writeMastery([...mastered, id]);
  };

  const resetAll = () => writeMastery(EMPTY_MASTERY);

  return { mastered, unlock, resetAll };
}

export function ConceptMasteryBar({
  mastered,
  activeConcept,
  onSelectConcept,
  onReset,
}: {
  readonly mastered: readonly ConceptId[];
  readonly activeConcept: ConceptId;
  readonly onSelectConcept: (id: ConceptId) => void;
  readonly onReset: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const labMastered = CONCEPT_LIST.filter((c) => mastered.includes(c.id));
  const count = labMastered.length;
  const total = CONCEPT_LIST.length;
  const pct = Math.round((count / total) * 100);
  const circumference = 2 * Math.PI * 14;
  const dashOffset = circumference * (1 - count / total);

  const activeMeta = CONCEPT_LIST.find((c) => c.id === activeConcept) ?? CONCEPT_LIST[0];
  const activeUnlocked = mastered.includes(activeConcept);

  return (
    <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-page)] px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <svg
            width="34"
            height="34"
            viewBox="0 0 36 36"
            aria-hidden="true"
            className="shrink-0 -rotate-90"
          >
            <circle
              cx="18"
              cy="18"
              r="14"
              fill="none"
              stroke="var(--ds-line-subtle)"
              strokeWidth="3.5"
            />
            <circle
              cx="18"
              cy="18"
              r="14"
              fill="none"
              stroke="var(--ds-bun)"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-all duration-500"
            />
          </svg>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-[var(--ds-fg)]">
                Visual Mastery · {count}/{total}
              </span>
              <span className="rounded bg-[var(--ds-bun-wash)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--ds-bun-text)]">
                {pct}%
              </span>
            </div>
            <p className="text-[11px] text-[var(--ds-fg-muted)]">
              Solve a 1-click Predict check or step through a visual to unlock its Mental Model Receipt.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {count > 0 ? (
            <button
              type="button"
              onClick={onReset}
              className="ds-focus min-h-8 cursor-pointer rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 font-mono text-[11px] text-[var(--ds-fg-muted)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
            >
              Reset
            </button>
          ) : null}
          <button
            type="button"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((c) => !c)}
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 font-mono text-[11px] text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)]"
          >
            {collapsed ? (
              <>
                <Eye className="size-3.5" aria-hidden="true" />
                Show
              </>
            ) : (
              <>
                <EyeOff className="size-3.5" aria-hidden="true" />
                Hide
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div className="mt-2.5 space-y-2 border-t border-[var(--ds-line-subtle)] pt-2.5">
          <div className="flex flex-wrap gap-1.5">
            {CONCEPT_LIST.map((item) => {
              const done = mastered.includes(item.id);
              const current = item.id === activeConcept;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectConcept(item.id)}
                  className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors"
                  style={{
                    borderColor: done
                      ? 'var(--ds-ok-border)'
                      : current
                        ? 'var(--ds-fn-border)'
                        : 'var(--ds-line)',
                    backgroundColor: done
                      ? 'var(--ds-ok-wash)'
                      : current
                        ? 'var(--ds-fn-wash)'
                        : 'var(--ds-card)',
                    color: done
                      ? 'var(--ds-ok-text)'
                      : current
                        ? 'var(--ds-fn-text)'
                        : 'var(--ds-fg-muted)',
                  }}
                >
                  {done ? (
                    <Check className="size-3" aria-hidden="true" />
                  ) : (
                    <span className="size-1.5 rounded-full bg-current opacity-60" aria-hidden="true" />
                  )}
                  {item.label}
                </button>
              );
            })}
          </div>
          {activeUnlocked ? (
            <div className="flex items-start gap-2 rounded-lg border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] px-3 py-2 text-xs text-[var(--ds-ok-text)]">
              <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                <strong className="font-semibold">Mental Model Unlocked:</strong> {activeMeta.receipt}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface PredictOption {
  readonly id: string;
  readonly label: string;
  readonly feedback: string;
}

export interface PredictChallengeConfig {
  readonly prompt: string;
  readonly options: readonly PredictOption[];
  readonly correctId: string;
  readonly onRevealProof?: () => void;
}

export function PredictChallenge({
  config,
  solved,
  onSolved,
}: {
  readonly config: PredictChallengeConfig;
  readonly solved: boolean;
  readonly onSolved: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const pickedOption = config.options.find((o) => o.id === picked) ?? null;
  const isCorrect = picked === config.correctId;

  const choose = (id: string) => {
    setPicked(id);
    if (id === config.correctId) {
      onSolved();
      config.onRevealProof?.();
    }
  };

  return (
    <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-page)] p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-cls-text)]">
          <HelpCircle className="size-3.5" aria-hidden="true" />
          Predict Before Running
        </span>
        {solved ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-[var(--ds-ok-wash)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ds-ok-text)]">
            <Check className="size-3" aria-hidden="true" />
            Aha! Verified
          </span>
        ) : (
          <span className="font-mono text-[10px] text-[var(--ds-fg-subtle)]">
            Optional 5-second intuition check
          </span>
        )}
      </div>

      <p className="mt-1.5 text-sm font-medium text-[var(--ds-fg)]">{config.prompt}</p>

      <div className="mt-2.5 flex flex-wrap gap-2">
        {config.options.map((opt) => {
          const selected = picked === opt.id;
          const right = opt.id === config.correctId;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={selected}
              onClick={() => choose(opt.id)}
              className="ds-focus min-h-9 cursor-pointer rounded-lg border px-3 py-1.5 text-left text-xs font-medium transition-colors"
              style={{
                borderColor: selected
                  ? right
                    ? 'var(--ds-ok)'
                    : 'var(--ds-err)'
                  : 'var(--ds-line)',
                backgroundColor: selected
                  ? right
                    ? 'var(--ds-ok-wash)'
                    : 'var(--ds-err-wash)'
                  : 'var(--ds-card)',
                color: selected
                  ? right
                    ? 'var(--ds-ok-text)'
                    : 'var(--ds-err-text)'
                  : 'var(--ds-fg)',
              }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {pickedOption ? (
        <div
          aria-live="polite"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed"
          style={{
            borderColor: isCorrect ? 'var(--ds-ok-border)' : 'var(--ds-warn-border)',
            backgroundColor: isCorrect ? 'var(--ds-ok-wash)' : 'var(--ds-warn-wash)',
            color: isCorrect ? 'var(--ds-ok-text)' : 'var(--ds-warn-text)',
          }}
        >
          <span>
            <strong className="font-semibold">
              {isCorrect ? 'Spot on! ' : 'Good guess — look closely: '}
            </strong>
            {pickedOption.feedback}
          </span>
          {!isCorrect && config.onRevealProof ? (
            <button
              type="button"
              onClick={() => {
                setPicked(config.correctId);
                onSolved();
                config.onRevealProof?.();
              }}
              className="ds-focus min-h-7 shrink-0 cursor-pointer rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 font-mono text-[11px] font-semibold text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              Watch Visual Proof
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface StageCodeLine {
  readonly n: number;
  readonly text: string;
}

const SPEEDS = [0.5, 1, 2] as const;

export function VisualStage({
  analogy,
  trackLabel,
  trackTone,
  stepIndex,
  totalSteps,
  stepTitle,
  stepCaption,
  statusPill,
  statusTone = 'ok',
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
  inspectorExtra,
  codeFile,
  codeLines,
  activeCodeLines,
  predict,
  solved,
  onSolved,
}: {
  readonly analogy: string;
  readonly trackLabel: string;
  readonly trackTone: 'fn' | 'cls' | 'bun';
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly stepTitle: string;
  readonly stepCaption: string;
  readonly statusPill: string;
  readonly statusTone?: 'ok' | 'err' | 'warn' | 'bun';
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
  readonly inspectorExtra?: ReactNode;
  readonly codeFile: string;
  readonly codeLines: readonly StageCodeLine[];
  readonly activeCodeLines: readonly number[];
  readonly predict?: PredictChallengeConfig;
  readonly solved?: boolean;
  readonly onSolved?: () => void;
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
    <div className="not-prose my-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-3.5 py-2.5">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          <span className="mr-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--ds-link)]">
            Mental Model
          </span>
          {analogy}
        </p>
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

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.28fr)_minmax(0,0.82fr)]">
        <div
          className="flex min-w-0 flex-col justify-center overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)] p-3.5 sm:p-4"
          style={{ boxShadow: 'var(--ds-inner-well)' }}
        >
          {canvas}
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <div
            aria-live="polite"
            className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-page)] p-4"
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
            <h3 className="mt-2 text-base font-semibold tracking-tight text-[var(--ds-fg)]">
              {stepTitle}
            </h3>
            <p className="mt-1 text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
              {stepCaption}
            </p>
            {inspectorExtra ? <div className="mt-3">{inspectorExtra}</div> : null}
          </div>

          <div
            className="min-w-0 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
            style={{ boxShadow: 'var(--ds-inner-well)' }}
          >
            <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-1.5 font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
              <span>{codeFile}</span>
              <span>Synced with visual</span>
            </div>
            <div className="ds-thin-scroll max-w-full overflow-x-auto py-2 font-mono text-[11.5px] leading-6">
              {codeLines.map((line) => {
                const active = activeCodeLines.includes(line.n);
                return (
                  <div
                    key={`${codeFile}-${line.n}`}
                    className={`flex min-w-max items-center gap-2 px-3 transition-colors ${active ? 'ds-code-line-active' : ''}`}
                  >
                    <span className="w-4 shrink-0 select-none text-right text-[10px] tabular-nums text-[var(--ds-fg-subtle)]">
                      {line.n}
                    </span>
                    <code className="whitespace-pre pr-3">
                      <HighlightedLine text={line.text || ' '} />
                    </code>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous visual step"
            className="ds-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={playing ? 'Pause guided story' : 'Play guided story'}
            className="ds-focus ds-btn-primary inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold"
          >
            {playing ? (
              <Pause className="size-3.5" aria-hidden="true" />
            ) : (
              <Play className="size-3.5" aria-hidden="true" />
            )}
            {playing ? 'Pause' : stepIndex >= totalSteps - 1 ? 'Replay Story' : 'Play Story'}
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next visual step"
            className="ds-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onReset}
            aria-label="Reset visual story"
            className="ds-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
          </button>
        </div>

        <fieldset className="m-0 flex items-center gap-1.5 border-0 p-0">
          <legend className="sr-only">Jump to story step</legend>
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
          <legend className="sr-only">Story playback speed</legend>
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
              {s}×
            </button>
          ))}
        </fieldset>
      </div>

      {predict && onSolved ? (
        <PredictChallenge config={predict} solved={Boolean(solved)} onSolved={onSolved} />
      ) : null}
    </div>
  );
}

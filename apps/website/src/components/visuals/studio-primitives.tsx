'use client';

import {
  ArrowDownRight,
  Ban,
  Check,
  Copy,
  CornerUpLeft,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  StepForward,
  Zap,
} from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { HighlightedLine } from './syntax-tokens';

export interface Grid12Props {
  children: ReactNode;
  className?: string;
  flush?: boolean;
}

export function Grid12({ children, className = '', flush = false }: Grid12Props) {
  return (
    <div className={`ds-grid-12 ${flush ? 'ds-grid-flush' : ''} ${className}`}>{children}</div>
  );
}

export interface ScrollRevealProps {
  children: ReactNode;
  index?: number;
  className?: string;
}

export function ScrollReveal({ children, index = 0, className = '' }: ScrollRevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline: view()')) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      const id = window.requestAnimationFrame(() => setRevealed(true));
      return () => window.cancelAnimationFrame(id);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setRevealed(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.12 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const style = { '--step-index': index } as CSSProperties;

  return (
    <div
      ref={ref}
      style={style}
      data-revealed={revealed ? 'true' : 'false'}
      className={`ds-scroll-reveal ${className}`}
    >
      {children}
    </div>
  );
}

export interface SegmentedTabItem<T extends string = string> {
  id: T;
  label: string;
  badge?: string;
}

export interface SegmentedTabsProps<T extends string = string> {
  items: readonly SegmentedTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}

export function SegmentedTabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = '',
}: SegmentedTabsProps<T>) {
  const railRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({ left: 3, width: 0 });
  const baseId = useId();

  const measure = useCallback(() => {
    const activeIndex = items.findIndex((item) => item.id === value);
    const activeBtn = buttonRefs.current[activeIndex];
    if (!activeBtn) return;
    setIndicator({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth });
  }, [items, value]);

  useLayoutEffect(() => {
    measure();
    const raf = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(raf);
  }, [measure]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) {
      ro.observe(rail);
      for (const btn of buttonRefs.current) {
        if (btn) ro.observe(btn);
      }
    }
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
      ro?.disconnect();
    };
  }, [measure, items.length]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = items.length - 1;
    if (nextIndex === -1) return;
    event.preventDefault();
    const target = items[nextIndex];
    if (!target) return;
    onChange(target.id);
    buttonRefs.current[nextIndex]?.focus();
  };

  return (
    <div ref={railRef} role="tablist" aria-label={ariaLabel} className={`ds-tab-rail ${className}`}>
      <span
        aria-hidden="true"
        className="ds-tab-indicator"
        style={{
          width: `${indicator.width}px`,
          transform: `translateX(${indicator.left}px)`,
          opacity: indicator.width > 0 ? 1 : 0,
        }}
      />
      {items.map((item, index) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            id={`${baseId}-${item.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`ds-focus ds-btn-press relative z-10 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[5px] px-3 text-xs font-medium whitespace-nowrap transition-colors ${
              selected ? 'text-[var(--ds-fg)]' : 'text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg-secondary)]'
            }`}
          >
            <span>{item.label}</span>
            {item.badge ? (
              <span className="ds-tabular rounded bg-[var(--ds-page)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface CopyCheckButtonProps {
  value: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
}

export function CopyCheckButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  className = '',
}: CopyCheckButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? copiedLabel : label}
      className={`ds-focus ds-btn-press inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
        copied
          ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
          : 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]'
      } ${className}`}
    >
      {copied ? (
        <Check className="ds-micro-pop size-3.5" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
      <span>{copied ? copiedLabel : label}</span>
      <span className="sr-only" aria-live="polite">
        {copied ? `${copiedLabel} to clipboard` : ''}
      </span>
    </button>
  );
}

type TraceKind = 'enter' | 'handler' | 'exit' | 'short' | 'skip';

interface TraceDemoStep {
  id: string;
  kind: TraceKind;
  depth: 0 | 1 | 2;
  name: string;
  phase: string;
  ms: string;
  barStart: number;
  barWidth: number;
  line: number;
  note: string;
}

const TRACE_DEMO_CODE = [
  "import { createApp } from 'nextrush';",
  'const app = createApp();',
  '',
  'app.use(async (ctx, next) => {',
  '  const started = performance.now();',
  '  await next();',
  '  const ms = Math.round(performance.now() - started);',
  "  ctx.set('x-response-ms', String(ms));",
  '});',
  '',
  'app.use(async (ctx, next) => {',
  "  if (!ctx.get('authorization')) {",
  "    return ctx.json({ code: 'UNAUTHORIZED' }, 401);",
  '  }',
  '  await next();',
  '});',
  '',
  "app.get('/api/profile', (ctx) => {",
  "  ctx.json({ user: 'ada', track: 'functional' }, 200);",
  '});',
] as const;

const HAPPY_STEPS: readonly TraceDemoStep[] = [
  { id: 'h-1', kind: 'enter', depth: 0, name: 'timingMiddleware', phase: 'enter', ms: '0.04 ms', barStart: 0, barWidth: 16, line: 5, note: 'Starts timer, then hands control to the next layer.' },
  { id: 'h-2', kind: 'enter', depth: 1, name: 'authGuard', phase: 'enter', ms: '0.18 ms', barStart: 12, barWidth: 26, line: 11, note: 'Bearer token verified. Calls await next().' },
  { id: 'h-3', kind: 'handler', depth: 2, name: 'GET /api/profile', phase: 'handler', ms: '0.42 ms', barStart: 32, barWidth: 42, line: 19, note: 'Returns 200 OK with JSON user profile.' },
  { id: 'h-4', kind: 'exit', depth: 1, name: 'authGuard', phase: 'unwind', ms: '0.49 ms', barStart: 70, barWidth: 16, line: 15, note: 'Resumes after handler finishes.' },
  { id: 'h-5', kind: 'exit', depth: 0, name: 'timingMiddleware', phase: 'unwind', ms: '0.58 ms', barStart: 82, barWidth: 18, line: 8, note: 'Adds x-response-ms header before sending response.' },
];

const SHORT_CIRCUIT_STEPS: readonly TraceDemoStep[] = [
  { id: 's-1', kind: 'enter', depth: 0, name: 'timingMiddleware', phase: 'enter', ms: '0.03 ms', barStart: 0, barWidth: 18, line: 5, note: 'Starts timer, then hands control to authGuard.' },
  { id: 's-2', kind: 'short', depth: 1, name: 'authGuard', phase: '401 stop', ms: '0.11 ms', barStart: 16, barWidth: 44, line: 13, note: 'No authorization header. Replies 401 and skips downstream.' },
  { id: 's-3', kind: 'skip', depth: 2, name: 'GET /api/profile', phase: 'skipped', ms: '0.00 ms', barStart: 0, barWidth: 0, line: 18, note: 'Never executes because authGuard did not call next().' },
  { id: 's-4', kind: 'exit', depth: 0, name: 'timingMiddleware', phase: 'unwind', ms: '0.19 ms', barStart: 62, barWidth: 38, line: 8, note: 'Outer unwind still runs and stamps x-response-ms.' },
];

function barColor(kind: TraceKind) {
  if (kind === 'handler') return 'var(--ds-info)';
  if (kind === 'short') return 'var(--ds-err)';
  if (kind === 'exit') return 'var(--ds-ok)';
  if (kind === 'enter') return 'var(--ds-fn)';
  return 'transparent';
}

function phaseBadgeClass(kind: TraceKind) {
  if (kind === 'handler') return 'border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] text-[var(--ds-info-text)]';
  if (kind === 'short') return 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]';
  if (kind === 'exit') return 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]';
  if (kind === 'skip') return 'border-[var(--ds-line)] bg-[var(--ds-code)] text-[var(--ds-fg-subtle)]';
  return 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]';
}

function TraceNodeIcon({ kind }: { kind: TraceKind }) {
  if (kind === 'handler') return <Zap className="size-3.5" aria-hidden="true" />;
  if (kind === 'short') return <ShieldAlert className="size-3.5" aria-hidden="true" />;
  if (kind === 'skip') return <Ban className="size-3.5" aria-hidden="true" />;
  if (kind === 'exit') return <CornerUpLeft className="size-3.5" aria-hidden="true" />;
  return <ArrowDownRight className="size-3.5" aria-hidden="true" />;
}

export function StepTraceLab() {
  const [simulate401, setSimulate401] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pulseKey, setPulseKey] = useState(0);

  const steps = simulate401 ? SHORT_CIRCUIT_STEPS : HAPPY_STEPS;
  const clampedIndex = Math.min(activeIndex, steps.length - 1);
  const activeStep = steps[clampedIndex];
  const isComplete = clampedIndex === steps.length - 1;

  useEffect(() => {
    if (!playing) return;
    if (clampedIndex >= steps.length - 1) {
      const stop = window.requestAnimationFrame(() => {
        setPlaying(false);
        setPulseKey((k) => k + 1);
      });
      return () => window.cancelAnimationFrame(stop);
    }
    const timer = window.setTimeout(() => {
      setActiveIndex((curr) => Math.min(curr + 1, steps.length - 1));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [playing, clampedIndex, steps.length]);

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (clampedIndex >= steps.length - 1) {
      setActiveIndex(0);
    }
    setPlaying(true);
  };

  const handleStep = () => {
    setPlaying(false);
    const next = (clampedIndex + 1) % steps.length;
    setActiveIndex(next);
    if (next === steps.length - 1) setPulseKey((k) => k + 1);
  };

  const handleReset = () => {
    setPlaying(false);
    setActiveIndex(0);
  };

  const handleModeChange = (next401: boolean) => {
    setPlaying(false);
    setSimulate401(next401);
    setActiveIndex(0);
  };

  const nodeClass = (kind: TraceKind, active: boolean, reached: boolean) => {
    if (kind === 'short' && (active || reached)) {
      return 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]';
    }
    if (kind === 'skip' && (active || reached)) {
      return 'border-[var(--ds-line)] bg-[var(--ds-code)] text-[var(--ds-fg-subtle)]';
    }
    if (active) {
      return 'border-[var(--ds-fn)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]';
    }
    if (reached) {
      return 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]';
    }
    return 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-subtle)]';
  };

  return (
    <div
      className="overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
      style={{ boxShadow: 'var(--ds-shadow-l3)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex items-center rounded-md border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-ok-text)]">
            GET
          </span>
          <span className="truncate font-mono text-xs font-medium text-[var(--ds-fg)]">/api/profile</span>
          <span className="hidden rounded-full border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[10px] text-[var(--ds-fg-muted)] sm:inline-flex">
            {simulate401 ? 'No auth header' : 'Bearer token attached'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleModeChange(!simulate401)}
            aria-pressed={simulate401}
            className={`ds-focus ds-btn-press inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
              simulate401
                ? 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]'
                : 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]'
            }`}
          >
            <ShieldAlert className="size-3.5" aria-hidden="true" />
            {simulate401 ? '401 Mode' : 'Test 401'}
          </button>
          <button
            type="button"
            onClick={handleReset}
            aria-label="Reset trace"
            className="ds-focus ds-btn-press inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleStep}
            className="ds-focus ds-btn-press inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs font-medium text-[var(--ds-fg)] hover:border-[var(--ds-line-strong)]"
          >
            <StepForward className="size-3.5" aria-hidden="true" />
            Step
          </button>
          <button
            type="button"
            onClick={handleTogglePlay}
            className="ds-focus ds-btn-press inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ds-brand-solid)] px-3 text-xs font-semibold text-[var(--ds-on-brand)] hover:bg-[var(--ds-brand-solid-hover)]"
          >
            {playing ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
            {playing ? 'Pause' : 'Play'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="min-w-0 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code)] lg:col-span-7 lg:border-r lg:border-b-0">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
            <span className="inline-flex min-w-0 items-center gap-2">
              <span className="rounded border border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ds-info-text)]">
                TS
              </span>
              <span className="truncate">src/app.ts</span>
            </span>
            <span className="ds-tabular shrink-0 text-[var(--ds-fg-subtle)]">Line {activeStep.line}</span>
          </div>
          <div className="ds-thin-scroll overflow-x-auto py-3">
            <pre className="ds-type-code-studio m-0 min-w-max">
              <code>
                {TRACE_DEMO_CODE.map((text, idx) => {
                  const lineNo = idx + 1;
                  const isHighlighted = lineNo === activeStep.line;
                  return (
                    <div
                      key={lineNo}
                      className={`grid grid-cols-[2.75rem_minmax(0,1fr)] pr-4 transition-colors duration-150 ${
                        isHighlighted ? 'ds-code-line-active' : ''
                      }`}
                    >
                      <span
                        className={`ds-tabular select-none pr-3 text-right ${
                          isHighlighted ? 'font-semibold text-[var(--ds-fn-text)]' : 'text-[var(--ds-fg-subtle)]'
                        }`}
                      >
                        {lineNo}
                      </span>
                      <span className="whitespace-pre">
                        <HighlightedLine text={text || ' '} />
                      </span>
                    </div>
                  );
                })}
              </code>
            </pre>
          </div>
        </div>

        <div className="min-w-0 flex flex-col bg-[var(--ds-card)] lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] px-4 py-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
            <span>Execution timeline</span>
            <span
              className={`ds-tabular font-semibold ${
                simulate401 ? 'text-[var(--ds-err-text)]' : 'text-[var(--ds-ok-text)]'
              }`}
            >
              {simulate401 ? '401 Unauthorized · 0.19 ms' : '200 OK · 0.58 ms'}
            </span>
          </div>

          <div className="flex-1 px-4 py-3.5 sm:px-5">
            <ol className="space-y-2" aria-label="Execution trace steps">
              {steps.map((step, index) => {
                const active = index === clampedIndex;
                const reached = index < clampedIndex;
                const depthStyle =
                  step.depth > 0
                    ? { marginInlineStart: `${step.depth * 14}px` }
                    : undefined;
                return (
                  <li key={`${simulate401 ? 's' : 'h'}-${step.id}`} style={depthStyle} className="relative">
                    {step.depth > 0 ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 -left-2.5 h-full w-2 -translate-y-1/2 rounded-bl border-b border-l border-[var(--ds-line-strong)] opacity-55"
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        setActiveIndex(index);
                      }}
                      className={`ds-focus ds-btn-press flex w-full cursor-pointer flex-col gap-2 rounded-xl border px-3 py-2.5 text-left transition-all ${
                        active
                          ? step.kind === 'short'
                            ? 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] shadow-[var(--ds-shadow-l2)]'
                            : 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] shadow-[var(--ds-shadow-l2)]'
                          : 'border-[var(--ds-line-subtle)] bg-[var(--ds-page)] hover:border-[var(--ds-line-strong)]'
                      } ${!active && !reached ? 'opacity-60' : 'opacity-100'}`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors ${nodeClass(
                            step.kind,
                            active,
                            reached,
                          )}`}
                        >
                          <TraceNodeIcon kind={step.kind} />
                        </span>

                        <span
                          className={`min-w-0 flex-1 truncate font-mono text-xs font-semibold ${
                            step.kind === 'skip'
                              ? 'text-[var(--ds-fg-muted)] line-through'
                              : 'text-[var(--ds-fg)]'
                          }`}
                        >
                          {step.name}
                        </span>

                        <span
                          className={`hidden shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium sm:inline-flex ${phaseBadgeClass(
                            step.kind,
                          )}`}
                        >
                          {step.phase}
                        </span>

                        <span className="ds-tabular shrink-0 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)]">
                          {step.ms}
                        </span>
                      </div>

                      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--ds-code)]">
                        {step.kind === 'skip' ? (
                          <div className="h-full w-full border-b border-dashed border-[var(--ds-line-strong)] opacity-60" />
                        ) : (
                          <div
                            className="absolute inset-y-0 rounded-full transition-all duration-300"
                            style={{
                              left: `${step.barStart}%`,
                              width: `${active || reached ? step.barWidth : Math.max(8, step.barWidth * 0.45)}%`,
                              backgroundColor: barColor(step.kind),
                              opacity: active || reached ? 1 : 0.35,
                            }}
                          />
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>

          <div
            key={pulseKey}
            className={`relative border-t px-4 py-3 text-xs sm:px-5 ${
              isComplete && !simulate401
                ? 'ds-checkpoint-pulse border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                : isComplete && simulate401
                  ? 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]'
                  : 'border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] text-[var(--ds-fg-secondary)]'
            }`}
            aria-live="polite"
          >
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-0.5 bg-[var(--ds-line-subtle)]"
            >
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${((clampedIndex + 1) / steps.length) * 100}%`,
                  backgroundColor: simulate401 ? 'var(--ds-err)' : isComplete ? 'var(--ds-ok)' : 'var(--ds-fn)',
                }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] font-semibold">
              <span className="ds-tabular">
                Step {clampedIndex + 1} / {steps.length}
              </span>
              <span>
                {isComplete
                  ? simulate401
                    ? '401 short-circuit verified'
                    : '200 trace order passed'
                  : 'Click any row to inspect'}
              </span>
            </div>
            <p className="mt-1 leading-relaxed">{activeStep.note}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

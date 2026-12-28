'use client';

import {
  Check,
  ChevronDown,
  Circle,
  Copy,
  CornerDownRight,
  Play,
  Slash,
  X,
} from 'lucide-react';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

export type StepState = 'pending' | 'active' | 'done' | 'bypassed' | 'error';

export interface PipelineStepItem {
  readonly id: string;
  readonly label: string;
  readonly sub?: string;
  readonly state: StepState;
  readonly detail?: string;
  readonly command?: string;
  readonly verifyLabel?: string;
  readonly meta?: string;
}

export interface PipelineDetour {
  readonly fromIndex: number;
  readonly toIndex: number;
  readonly label: string;
  readonly tone?: 'err' | 'warn';
}

function stateVisuals(state: StepState): {
  readonly border: string;
  readonly bg: string;
  readonly fg: string;
  readonly badge: string;
  readonly dashed: boolean;
} {
  switch (state) {
    case 'active':
      return {
        border: 'var(--ds-brand-solid)',
        bg: 'var(--ds-fn-wash)',
        fg: 'var(--ds-fn-text)',
        badge: 'Active',
        dashed: false,
      };
    case 'done':
      return {
        border: 'var(--ds-ok)',
        bg: 'var(--ds-ok-wash)',
        fg: 'var(--ds-ok-text)',
        badge: 'Done',
        dashed: false,
      };
    case 'error':
      return {
        border: 'var(--ds-err)',
        bg: 'var(--ds-err-wash)',
        fg: 'var(--ds-err-text)',
        badge: 'Error',
        dashed: false,
      };
    case 'bypassed':
      return {
        border: 'var(--ds-line)',
        bg: 'var(--ds-page)',
        fg: 'var(--ds-fg-muted)',
        badge: 'Bypassed',
        dashed: true,
      };
    default:
      return {
        border: 'var(--ds-line)',
        bg: 'var(--ds-card)',
        fg: 'var(--ds-fg-muted)',
        badge: 'Pending',
        dashed: false,
      };
  }
}

function StepIcon({ state }: { readonly state: StepState }) {
  switch (state) {
    case 'done':
      return <Check className="size-3.5" aria-hidden="true" />;
    case 'active':
      return <Play className="size-3 fill-current" aria-hidden="true" />;
    case 'error':
      return <X className="size-3.5" aria-hidden="true" />;
    case 'bypassed':
      return <Slash className="size-3" aria-hidden="true" />;
    default:
      return <Circle className="size-3" aria-hidden="true" />;
  }
}

interface ArcCoords {
  readonly x1: number;
  readonly x2: number;
  readonly width: number;
}

export function PipelineStepper({
  steps,
  variant = 'pipeline',
  detour,
  selectedIndex,
  onSelectStep,
  label = 'Execution pipeline',
}: {
  readonly steps: readonly PipelineStepItem[];
  readonly variant?: 'pipeline' | 'setup';
  readonly detour?: PipelineDetour | null;
  readonly selectedIndex?: number;
  readonly onSelectStep?: (index: number) => void;
  readonly label?: string;
}) {
  const [internalOpen, setInternalOpen] = useState<number | null>(() => {
    const firstActive = steps.findIndex((s) => s.state === 'active' || s.state === 'error');
    return firstActive >= 0 ? firstActive : null;
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [arc, setArc] = useState<ArcCoords | null>(null);

  const activeSelection = selectedIndex !== undefined ? selectedIndex : internalOpen;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const copyCommand = useCallback((id: string, command: string) => {
    void navigator.clipboard?.writeText(command).catch(() => undefined);
    setCopiedId(id);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1600);
  }, []);

  const measureArc = useCallback(() => {
    if (variant !== 'pipeline' || !detour || !railRef.current) {
      setArc(null);
      return;
    }
    const container = railRef.current;
    const fromBtn = nodeRefs.current[detour.fromIndex];
    const toBtn = nodeRefs.current[detour.toIndex];
    if (!fromBtn || !toBtn) {
      setArc(null);
      return;
    }
    const cRect = container.getBoundingClientRect();
    const fRect = fromBtn.getBoundingClientRect();
    const tRect = toBtn.getBoundingClientRect();
    if (cRect.width < 40 || Math.abs(fRect.top - tRect.top) > 16) {
      setArc(null);
      return;
    }
    const x1 = fRect.left - cRect.left + fRect.width / 2;
    const x2 = tRect.left - cRect.left + tRect.width / 2;
    setArc({ x1, x2, width: cRect.width });
  }, [variant, detour]);

  useLayoutEffect(() => {
    measureArc();
  }, [measureArc, steps]);

  useEffect(() => {
    if (variant !== 'pipeline' || !railRef.current) return;
    const ro = new ResizeObserver(() => measureArc());
    ro.observe(railRef.current);
    return () => ro.disconnect();
  }, [variant, measureArc]);

  const handleSelect = (idx: number) => {
    if (onSelectStep) {
      onSelectStep(idx);
    } else {
      setInternalOpen((prev) => (prev === idx ? null : idx));
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const isHorizontal = variant === 'pipeline';
    const nextKey = isHorizontal ? 'ArrowRight' : 'ArrowDown';
    const prevKey = isHorizontal ? 'ArrowLeft' : 'ArrowUp';

    let target: number | null = null;
    if (event.key === nextKey) target = (idx + 1) % steps.length;
    else if (event.key === prevKey) target = (idx - 1 + steps.length) % steps.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = steps.length - 1;

    if (target === null) return;
    event.preventDefault();
    nodeRefs.current[target]?.focus();
    handleSelect(target);
  };

  if (variant === 'setup') {
    return (
      <ol aria-label={label} className="not-prose relative m-0 list-none space-y-2.5 p-0">
        {steps.map((step, idx) => {
          const vis = stateVisuals(step.state);
          const isLast = idx === steps.length - 1;
          const isOpen = activeSelection === idx;
          const isCopied = copiedId === step.id;
          return (
            <li key={step.id} className="relative pl-10">
              {!isLast ? (
                <span
                  aria-hidden="true"
                  className="absolute left-[13px] top-8 bottom-[-12px] w-px bg-[var(--ds-line)]"
                />
              ) : null}
              <span
                aria-hidden="true"
                className="absolute left-0 top-1 inline-flex size-7 items-center justify-center rounded-full border font-mono text-[11px] font-bold"
                style={{
                  borderColor: vis.border,
                  backgroundColor: vis.bg,
                  color: vis.fg,
                  borderStyle: vis.dashed ? 'dashed' : 'solid',
                }}
              >
                {step.state === 'done' || step.state === 'error' ? (
                  <StepIcon state={step.state} />
                ) : (
                  idx + 1
                )}
              </span>

              <div
                className="rounded-xl border bg-[var(--ds-card)] p-3.5 transition-colors"
                style={{
                  borderColor: isOpen ? vis.border : 'var(--ds-line-subtle)',
                  borderStyle: vis.dashed ? 'dashed' : 'solid',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    ref={(el) => {
                      nodeRefs.current[idx] = el;
                    }}
                    type="button"
                    aria-expanded={step.detail ? isOpen : undefined}
                    onClick={() => handleSelect(idx)}
                    onKeyDown={(e) => handleKeyDown(e, idx)}
                    className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-2 rounded-md text-left"
                  >
                    <span className="text-sm font-semibold text-[var(--ds-fg)]">{step.label}</span>
                    {step.sub ? (
                      <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
                        {step.sub}
                      </span>
                    ) : null}
                    {step.detail ? (
                      <ChevronDown
                        className="size-3.5 text-[var(--ds-fg-subtle)] transition-transform duration-200"
                        style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>

                  <div className="flex items-center gap-1.5">
                    {step.verifyLabel ? (
                      <span
                        className="rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold"
                        style={{
                          backgroundColor: 'var(--ds-ok-wash)',
                          color: 'var(--ds-ok-text)',
                        }}
                      >
                        {step.verifyLabel}
                      </span>
                    ) : null}
                    <span
                      className="rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase"
                      style={{ backgroundColor: vis.bg, color: vis.fg }}
                    >
                      {vis.badge}
                    </span>
                  </div>
                </div>

                {step.command ? (
                  <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] px-3 py-2 font-mono text-xs text-[var(--ds-fg)]">
                    <div className="ds-thin-scroll min-w-0 flex-1 overflow-x-auto whitespace-nowrap">
                      <span className="mr-2 select-none text-[var(--ds-bun-text)]">$</span>
                      <code>{step.command}</code>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyCommand(step.id, step.command ?? '')}
                      aria-label={`Copy command for ${step.label}`}
                      className="ds-focus inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 text-[11px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)]"
                    >
                      {isCopied ? (
                        <Check className="size-3 text-[var(--ds-ok-text)]" aria-hidden="true" />
                      ) : (
                        <Copy className="size-3" aria-hidden="true" />
                      )}
                      {isCopied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ) : null}

                {step.detail ? (
                  <div className="ds-disclosure-panel" data-open={isOpen ? 'true' : 'false'}>
                    <div className="ds-disclosure-inner">
                      <p className="pt-2.5 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                        {step.detail}
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
        <span className="sr-only" aria-live="polite">
          {copiedId ? 'Command copied to clipboard.' : ''}
        </span>
      </ol>
    );
  }

  const detourColor = detour?.tone === 'warn' ? 'var(--ds-warn)' : 'var(--ds-err)';
  const detourText = detour?.tone === 'warn' ? 'var(--ds-warn-text)' : 'var(--ds-err-text)';
  const detourWash = detour?.tone === 'warn' ? 'var(--ds-warn-wash)' : 'var(--ds-err-wash)';
  const selectedStep =
    activeSelection !== null && activeSelection >= 0 && activeSelection < steps.length
      ? steps[activeSelection]
      : null;

  return (
    <div className="not-prose space-y-2.5">
      <div ref={railRef} className="relative">
        {arc && detour ? (() => {
          const pillW = Math.min(156, Math.max(112, arc.width - 8));
          const midX = (arc.x1 + arc.x2) / 2;
          const pillX = Math.max(4, Math.min(arc.width - pillW - 4, midX - pillW / 2));
          return (
            <div className="pointer-events-none hidden md:block">
              <svg
                width={arc.width}
                height={46}
                viewBox={`0 0 ${arc.width} 46`}
                className="block w-full overflow-visible"
                aria-hidden="true"
              >
                <path
                  d={`M ${arc.x1} 42 Q ${midX} 6 ${arc.x2} 42`}
                  fill="none"
                  stroke={detourColor}
                  strokeWidth="2"
                  strokeDasharray="5 4"
                />
                <circle cx={arc.x1} cy={42} r="3.5" fill={detourColor} />
                <circle cx={arc.x2} cy={42} r="3.5" fill={detourColor} />
                <rect
                  x={pillX}
                  y="2"
                  width={pillW}
                  height="20"
                  rx="6"
                  fill="var(--ds-card)"
                  stroke={detourColor}
                  strokeWidth="1.2"
                />
                <text
                  x={pillX + pillW / 2}
                  y="15"
                  textAnchor="middle"
                  fontSize="10.5"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                  fill={detourText}
                >
                  {detour.label}
                </text>
              </svg>
            </div>
          );
        })() : null}

        {detour ? (
          <div
            className="mb-2 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-semibold md:hidden"
            style={{
              borderColor: detourColor,
              backgroundColor: detourWash,
              color: detourText,
            }}
          >
            <CornerDownRight className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Detour: {steps[detour.fromIndex]?.label} to {steps[detour.toIndex]?.label} (
              {detour.label})
            </span>
          </div>
        ) : null}

        <ol
          aria-label={label}
          className="relative m-0 grid list-none gap-2 p-0 md:[grid-template-columns:repeat(var(--stepper-cols),minmax(0,1fr))]"
          style={{ ['--stepper-cols' as string]: Math.max(1, steps.length) }}
        >
          {detour ? (
            <li
              aria-hidden="true"
              className="pointer-events-none absolute bottom-3 left-2.5 top-3 w-0.5 border-l-2 border-dashed md:hidden"
              style={{ borderColor: detourColor }}
            />
          ) : null}

          {steps.map((step, idx) => {
            const vis = stateVisuals(step.state);
            const isSelected = activeSelection === idx;
            const isDetourSource = detour?.fromIndex === idx;
            const isDetourTarget = detour?.toIndex === idx;
            return (
              <li
                key={step.id}
                className={detour ? 'relative pl-7 md:pl-0' : 'relative'}
              >
                {detour && (isDetourSource || isDetourTarget) ? (
                  <span
                    aria-hidden="true"
                    className="absolute left-1.5 top-5 size-2.5 rounded-full md:hidden"
                    style={{ backgroundColor: detourColor }}
                  />
                ) : null}

                <button
                  ref={(el) => {
                    nodeRefs.current[idx] = el;
                  }}
                  type="button"
                  aria-current={step.state === 'active' ? 'step' : undefined}
                  aria-pressed={isSelected}
                  onClick={() => handleSelect(idx)}
                  onKeyDown={(e) => handleKeyDown(e, idx)}
                  className="ds-focus flex min-h-20 w-full cursor-pointer flex-col justify-between rounded-xl border p-2.5 text-left transition-colors"
                  style={{
                    borderColor: isSelected ? 'var(--ds-brand-solid)' : vis.border,
                    borderStyle: vis.dashed ? 'dashed' : 'solid',
                    backgroundColor: vis.bg,
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="font-mono text-[10px] tabular-nums text-[var(--ds-fg-muted)]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span
                      className="inline-flex size-5 items-center justify-center rounded-full border"
                      style={{
                        borderColor: vis.border,
                        color: vis.fg,
                        backgroundColor: 'var(--ds-card)',
                      }}
                    >
                      <StepIcon state={step.state} />
                    </span>
                  </div>

                  <div className="mt-1.5">
                    <div className="font-mono text-[11.5px] font-bold leading-tight text-[var(--ds-fg)]">
                      {step.label}
                    </div>
                    {step.sub ? (
                      <div className="mt-0.5 truncate text-[10.5px] text-[var(--ds-fg-muted)]">
                        {step.sub}
                      </div>
                    ) : null}
                  </div>

                  <div
                    className="mt-1.5 font-mono text-[10px] font-semibold uppercase tracking-wide"
                    style={{ color: vis.fg }}
                  >
                    {vis.badge}
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {selectedStep?.detail ? (
        <div
          className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3 py-2 text-xs text-[var(--ds-fg-secondary)]"
          aria-live="polite"
        >
          <span className="mr-2 font-mono text-[11px] font-semibold text-[var(--ds-fg)]">
            {selectedStep.label}
          </span>
          <span>{selectedStep.detail}</span>
        </div>
      ) : null}
    </div>
  );
}

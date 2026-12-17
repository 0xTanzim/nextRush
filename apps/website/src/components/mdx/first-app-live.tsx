'use client';

import { Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const STEPS = ['Request', 'Adapter', 'Router · GET /', 'Handler · ctx.json', 'Response'] as const;

type Phase = 'idle' | 'running' | 'done';

export function FirstAppLive() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [activeStep, setActiveStep] = useState(-1);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const t of pending) window.clearTimeout(t);
    };
  }, []);

  const send = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setActiveStep(STEPS.length - 1);
      setPhase('done');
      return;
    }
    setPhase('running');
    setActiveStep(0);
    STEPS.forEach((_, i) => {
      timers.current.push(
        window.setTimeout(
          () => {
            setActiveStep(i);
            if (i === STEPS.length - 1) setPhase('done');
          },
          420 * (i + 1),
        ),
      );
    });
  };

  const running = phase === 'running';

  return (
    <div className="not-prose my-5 overflow-hidden rounded-xl bg-[var(--color-fd-card)] ring-1 ring-[color-mix(in_srgb,var(--color-fd-border)_75%,transparent)]">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[color-mix(in_srgb,var(--color-fd-muted)_40%,var(--color-fd-card))] px-4 py-2.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
            Try the request live
          </span>
          <span className="inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-500)_14%,transparent)] px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wide text-[var(--brand-link)]">
            Simulated in your browser
          </span>
        </span>
        <button
          type="button"
          onClick={send}
          disabled={running}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-solid)] px-3.5 py-2.5 min-h-11 text-xs font-semibold text-[var(--on-brand)] transition-colors hover:bg-[var(--brand-hover)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {phase === 'done' ? (
            <RotateCcw className="size-3.5" aria-hidden />
          ) : (
            <Play className="size-3.5" aria-hidden />
          )}
          {running ? 'Sending…' : phase === 'done' ? 'Send again' : 'Send GET /'}
        </button>
      </div>

      <div className="px-4 py-3.5">
        <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-2" aria-label="Request steps for the example app">
          {STEPS.map((step, i) => {
            const isActive = i === activeStep && phase !== 'idle';
            const isPast = phase === 'done' || i < activeStep;
            return (
              <li key={step} className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-xs transition-colors ${
                    isActive || isPast
                      ? 'bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)] font-semibold text-[var(--status-success-text)]'
                      : 'bg-[var(--color-fd-card)] text-[var(--text-secondary)] ring-1 ring-[var(--color-fd-border)]'
                  }`}
                >
                  {isPast && !isActive ? (
                    <span aria-hidden>✓</span>
                  ) : isActive ? (
                    <span aria-hidden className="size-1.5 rounded-full bg-current" />
                  ) : null}
                  {step}
                </span>
                {i < STEPS.length - 1 ? (
                  <span aria-hidden className="text-[var(--text-muted)]">
                    →
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>

        <div aria-live="polite" className="mt-3">
          {phase === 'done' ? (
            <>
              <p className="mb-1.5 flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--status-success-text)]">
                  200 <span className="font-sans font-medium">OK</span>
                </span>
                <span className="font-mono text-xs text-[var(--text-secondary)]">
                  <span className="font-bold text-[var(--status-info-text)]">GET</span> /
                </span>
              </p>
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--ink-code)] px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--editor-fg)]">
                {JSON.stringify({ message: 'Hello NextRush!' }, null, 2)}
              </pre>
              <p className="mt-2 text-xs text-[var(--text-muted)]">
                The same JSON the `ctx.json(...)` call in the code above sends back.
              </p>
            </>
          ) : (
            <p className="rounded-lg bg-[color-mix(in_srgb,var(--color-fd-muted)_40%,transparent)] px-3 py-2.5 text-sm text-[var(--text-secondary)]">
              {running
                ? 'Walking the request through the app…'
                : 'Press “Send GET /” to watch one request move through the app and come back as JSON.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

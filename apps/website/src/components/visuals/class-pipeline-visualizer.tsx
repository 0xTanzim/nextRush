'use client';

import { ShieldAlert, Sparkles, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type PredictChallengeConfig,
  type StageCodeLine,
  VisualStage,
  useConceptMastery,
} from './visual-stage';

type PipelineScenario = 'ok' | 'guard-403' | 'handler-500';

interface PipeStep {
  readonly stageIdx: number;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly codeLines: readonly number[];
}

const STAGES = [
  { id: 'mw', label: 'Middleware', sub: 'requestId' },
  { id: 'guard', label: '@UseGuards', sub: 'canActivate()' },
  { id: 'int-in', label: '@Interceptor (in)', sub: 'before handler' },
  { id: 'handler', label: '@Get Handler', sub: 'controller' },
  { id: 'int-out', label: '@Interceptor (out)', sub: 'wrap response' },
  { id: 'filter', label: '@Catch Filter', sub: 'error map' },
] as const;

const PIPELINE_CODE: readonly StageCodeLine[] = [
  { n: 1, text: "@Controller('/admin')" },
  { n: 2, text: '@UseGuards(RoleGuard)' },
  { n: 3, text: '@UseInterceptors(TimingInterceptor)' },
  { n: 4, text: '@UseFilters(AppExceptionFilter)' },
  { n: 5, text: 'export class AdminController {' },
  { n: 6, text: "  @Get('/metrics')" },
  { n: 7, text: '  metrics() { return this.stats.snapshot(); }' },
  { n: 8, text: '}' },
] as const;

function buildPipeSteps(mode: PipelineScenario): readonly PipeStep[] {
  if (mode === 'ok') {
    return [
      {
        stageIdx: 0,
        title: '1. Middleware runs first',
        caption: 'Global HTTP middleware runs before any class-based Guard or Interceptor.',
        statusPill: 'STAGE 1 · MW',
        statusTone: 'bun',
        codeLines: [1],
      },
      {
        stageIdx: 1,
        title: '2. @UseGuards checks permissions',
        caption: 'RoleGuard.canActivate(ctx) returns true — request is authorized to continue.',
        statusPill: 'GUARD · ALLOW',
        statusTone: 'ok',
        codeLines: [2],
      },
      {
        stageIdx: 2,
        title: '3. Interceptor wraps BEFORE handler',
        caption: 'TimingInterceptor starts a stopwatch and calls next() to invoke the controller method.',
        statusPill: 'INTERCEPT · IN',
        statusTone: 'bun',
        codeLines: [3],
      },
      {
        stageIdx: 3,
        title: '4. Controller @Get handler executes',
        caption: 'AdminController.metrics() returns a plain object — auto-serialized to JSON.',
        statusPill: 'HANDLER · 200',
        statusTone: 'ok',
        codeLines: [6, 7],
      },
      {
        stageIdx: 4,
        title: '5. Interceptor wraps AFTER handler',
        caption: 'TimingInterceptor attaches X-Duration-Ms and hands the 200 OK back. ExceptionFilter stays idle.',
        statusPill: 'DONE · 200 OK',
        statusTone: 'ok',
        codeLines: [3],
      },
    ];
  }

  if (mode === 'guard-403') {
    return [
      {
        stageIdx: 0,
        title: '1. Middleware attaches request ID',
        caption: 'Global middleware passes the request to the class pipeline.',
        statusPill: 'STAGE 1 · MW',
        statusTone: 'bun',
        codeLines: [1],
      },
      {
        stageIdx: 1,
        title: '2. RoleGuard denies access (403)!',
        caption: 'canActivate() returns false — Interceptor and Controller handler NEVER run!',
        statusPill: '403 GUARD DENIED',
        statusTone: 'err',
        codeLines: [2],
      },
      {
        stageIdx: 5,
        title: '3. @Catch ExceptionFilter formats 403',
        caption: 'AppExceptionFilter turns the Forbidden error into a clean nextrush.error.v1 JSON response.',
        statusPill: 'FILTER · 403 JSON',
        statusTone: 'err',
        codeLines: [4],
      },
    ];
  }

  return [
    {
      stageIdx: 0,
      title: '1. Middleware enters pipeline',
      caption: 'Global middleware initializes request tracing.',
      statusPill: 'STAGE 1 · MW',
      statusTone: 'bun',
      codeLines: [1],
    },
    {
      stageIdx: 1,
      title: '2. RoleGuard allows request',
      caption: 'Admin role verified — continues to Interceptor.',
      statusPill: 'GUARD · ALLOW',
      statusTone: 'ok',
      codeLines: [2],
    },
    {
      stageIdx: 2,
      title: '3. Interceptor enters before handler',
      caption: 'TimingInterceptor wraps the upcoming handler call.',
      statusPill: 'INTERCEPT · IN',
      statusTone: 'bun',
      codeLines: [3],
    },
    {
      stageIdx: 3,
      title: '4. Handler throws unexpected Error!',
      caption: 'stats.snapshot() throws — Interceptor outbound mapping is skipped and control jumps to ExceptionFilter.',
      statusPill: 'HANDLER · THROW',
      statusTone: 'err',
      codeLines: [7],
    },
    {
      stageIdx: 5,
      title: '5. @Catch Filter catches & returns 500',
      caption: 'AppExceptionFilter logs the stack server-side and returns a safe redacted 500 JSON envelope.',
      statusPill: 'FILTER · SAFE 500',
      statusTone: 'err',
      codeLines: [4],
    },
  ];
}

export function ClassPipelineVisualizer() {
  const mastery = useConceptMastery();
  const solved = mastery.mastered.includes('pipeline');
  const onSolved = useCallback(() => mastery.unlock('pipeline'), [mastery]);

  const [mode, setMode] = useState<PipelineScenario>('ok');
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const steps = useMemo(() => buildPipeSteps(mode), [mode]);
  const safeIdx = Math.min(stepIdx, steps.length - 1);
  const current = steps[safeIdx] ?? steps[0];

  useEffect(() => {
    if (!playing) return;
    const ms = Math.round(1150 / speed);
    const id = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= steps.length - 1) {
          setPlaying(false);
          onSolved();
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => window.clearInterval(id);
  }, [playing, speed, steps.length, onSolved]);

  const switchMode = useCallback((next: PipelineScenario, autoPlay: boolean) => {
    setMode(next);
    setStepIdx(0);
    if (autoPlay && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }, []);

  const predictConfig: PredictChallengeConfig = useMemo(
    () => ({
      prompt: 'If a @UseGuards check fails with 403, does @UseInterceptors still execute?',
      options: [
        {
          id: 'no',
          label: 'No — Guards run before Interceptors, jumping straight to ExceptionFilter',
          feedback:
            'Exact order is Middleware → Guard → Interceptor → Handler → ExceptionFilter. Watch the 403 Guard Denied path skip Interceptors!',
        },
        {
          id: 'yes',
          label: 'Yes — Interceptors always run before Guards',
          feedback:
            'Guards act as the security gate before Interceptors wrap handler execution.',
        },
      ],
      correctId: 'no',
      onRevealProof: () => switchMode('guard-403', true),
    }),
    [switchMode],
  );

  return (
    <VisualStage
      analogy="Think of the Class Pipeline like a train line with switches — Guards check tickets before Interceptors wrap the ride, and Exception Filters catch any derailment."
      trackLabel="@ Class-Based · Pipeline"
      trackTone="cls"
      stepIndex={safeIdx}
      totalSteps={steps.length}
      stepTitle={current.title}
      stepCaption={current.caption}
      statusPill={current.statusPill}
      statusTone={current.statusTone}
      playing={playing}
      speed={speed}
      onPrev={() => {
        setPlaying(false);
        setStepIdx(Math.max(0, safeIdx - 1));
      }}
      onNext={() => {
        setPlaying(false);
        const next = Math.min(steps.length - 1, safeIdx + 1);
        setStepIdx(next);
        if (next === steps.length - 1) onSolved();
      }}
      onTogglePlay={() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setStepIdx((prev) => (prev + 1) % steps.length);
          return;
        }
        if (safeIdx >= steps.length - 1) setStepIdx(0);
        setPlaying((p) => !p);
      }}
      onReset={() => {
        setPlaying(false);
        setStepIdx(0);
      }}
      onSelectStep={(idx) => {
        setPlaying(false);
        setStepIdx(idx);
      }}
      onSpeedChange={setSpeed}
      codeFile="src/admin.controller.ts"
      codeLines={PIPELINE_CODE}
      activeCodeLines={current.codeLines}
      predict={predictConfig}
      solved={solved}
      onSolved={onSolved}
      controls={
        <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
          <legend className="sr-only">Class pipeline scenario</legend>
          <button
            type="button"
            aria-pressed={mode === 'ok'}
            onClick={() => switchMode('ok', true)}
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
            style={{
              borderColor: mode === 'ok' ? 'var(--ds-ok)' : 'var(--ds-line)',
              backgroundColor: mode === 'ok' ? 'var(--ds-ok-wash)' : 'var(--ds-page)',
              color: mode === 'ok' ? 'var(--ds-ok-text)' : 'var(--ds-fg-secondary)',
            }}
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            200 Full Ride
          </button>
          <button
            type="button"
            aria-pressed={mode === 'guard-403'}
            onClick={() => switchMode('guard-403', true)}
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
            style={{
              borderColor: mode === 'guard-403' ? 'var(--ds-err)' : 'var(--ds-line)',
              backgroundColor: mode === 'guard-403' ? 'var(--ds-err-wash)' : 'var(--ds-page)',
              color: mode === 'guard-403' ? 'var(--ds-err-text)' : 'var(--ds-fg-secondary)',
            }}
          >
            <ShieldAlert className="size-3.5" aria-hidden="true" />
            Guard 403 Deny
          </button>
          <button
            type="button"
            aria-pressed={mode === 'handler-500'}
            onClick={() => switchMode('handler-500', true)}
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
            style={{
              borderColor: mode === 'handler-500' ? 'var(--ds-warn)' : 'var(--ds-line)',
              backgroundColor: mode === 'handler-500' ? 'var(--ds-warn-wash)' : 'var(--ds-page)',
              color: mode === 'handler-500' ? 'var(--ds-warn-text)' : 'var(--ds-fg-secondary)',
            }}
          >
            <Zap className="size-3.5" aria-hidden="true" />
            Handler Throw 500
          </button>
        </fieldset>
      }
      canvas={
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {STAGES.map((st, idx) => {
            const isActive = idx === current.stageIdx;
            const visited = steps.slice(0, safeIdx + 1).some((s) => s.stageIdx === idx);
            const skipped =
              (mode === 'guard-403' && idx >= 2 && idx <= 4) ||
              (mode === 'handler-500' && idx === 4) ||
              (mode === 'ok' && idx === 5);
            const isErr = isActive && current.statusTone === 'err';
            return (
              <div
                key={st.id}
                className="rounded-xl border p-3 transition-all duration-200"
                style={{
                  borderColor: isErr
                    ? 'var(--ds-err)'
                    : isActive
                      ? 'var(--ds-cls)'
                      : visited
                        ? 'var(--ds-cls-border)'
                        : 'var(--ds-line-subtle)',
                  backgroundColor: isErr
                    ? 'var(--ds-err-wash)'
                    : isActive
                      ? 'var(--ds-cls-wash)'
                      : 'var(--ds-page)',
                  opacity: skipped ? 0.38 : 1,
                }}
              >
                <div className="flex items-center justify-between font-mono text-[10px]">
                  <span className="text-[var(--ds-fg-subtle)]">0{idx + 1}</span>
                  <span
                    className="font-semibold uppercase"
                    style={{
                      color: isErr
                        ? 'var(--ds-err-text)'
                        : isActive
                          ? 'var(--ds-cls-text)'
                          : 'var(--ds-fg-subtle)',
                    }}
                  >
                    {skipped ? 'Skipped' : isActive ? 'Active' : visited ? 'Done' : 'Wait'}
                  </span>
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-[var(--ds-fg)]">{st.label}</div>
                <div className="text-[11px] text-[var(--ds-fg-muted)]">{st.sub}</div>
              </div>
            );
          })}
        </div>
      }
    />
  );
}

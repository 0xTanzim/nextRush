'use client';

import { ShieldAlert, Sparkles, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type PipelineDetour,
  type PipelineStepItem,
  PipelineStepper,
  type StepState,
} from './pipeline-stepper';
import {
  type StageCodeLine,
  type TraceTelemetryField,
  VisualStage,
} from './visual-stage';

type PipelineScenario = 'ok' | 'guard-403' | 'handler-500';

interface PipeStep {
  readonly stageIdx: number;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly codeLines: readonly number[];
  readonly branch: string;
  readonly gate: string;
  readonly handler: string;
}

const STAGES = [
  {
    id: 'mw',
    label: 'Middleware',
    sub: 'requestId',
    detail: 'Global HTTP middleware runs before any decorator-managed class stage.',
  },
  {
    id: 'guard',
    label: '@UseGuard',
    sub: 'canActivate()',
    detail: 'Authorization gate runs before interceptors and controller handlers.',
  },
  {
    id: 'int-in',
    label: 'Intercept in',
    sub: 'before next()',
    detail: 'Starts request timing and prepares outbound response wrapping.',
  },
  {
    id: 'handler',
    label: '@Get Handler',
    sub: 'metrics()',
    detail: 'Executes AdminController.metrics() and returns a JSON payload.',
  },
  {
    id: 'int-out',
    label: 'Intercept out',
    sub: 'X-Duration-Ms',
    detail: 'Attaches timing headers after a clean handler return.',
  },
  {
    id: 'filter',
    label: '@Catch Filter',
    sub: 'error.v1',
    detail: 'Maps thrown Forbidden or unhandled errors into a redacted JSON envelope.',
  },
] as const;

const PIPELINE_CODE: readonly StageCodeLine[] = [
  { n: 1, text: "@Controller('/admin')" },
  { n: 2, text: '@UseGuard(RoleGuard)', clickable: true },
  { n: 3, text: '@UseInterceptor(TimingInterceptor)', clickable: true },
  { n: 4, text: '@UseFilter(AppExceptionFilter)', clickable: true },
  { n: 5, text: 'export class AdminController {' },
  { n: 6, text: "  @Get('/metrics')", clickable: true },
  { n: 7, text: '  metrics() { return this.stats.snapshot(); }', clickable: true },
  { n: 8, text: '}' },
] as const;

function buildPipeSteps(mode: PipelineScenario): readonly PipeStep[] {
  if (mode === 'ok') {
    return [
      {
        stageIdx: 0,
        title: 'Middleware attaches request ID',
        caption: 'Global middleware runs first before any class-track decorator executes.',
        statusPill: 'STAGE 1 MW',
        statusTone: 'bun',
        codeLines: [1],
        branch: 'Middleware',
        gate: 'PASS',
        handler: 'pending',
      },
      {
        stageIdx: 1,
        title: 'RoleGuard authorizes admin role',
        caption: 'canActivate(ctx) returns true and permits entry into the interceptor.',
        statusPill: 'GUARD ALLOW',
        statusTone: 'ok',
        codeLines: [2],
        branch: '@UseGuard',
        gate: 'ALLOW',
        handler: 'pending',
      },
      {
        stageIdx: 2,
        title: 'TimingInterceptor enters before handler',
        caption: 'Captures start timestamp and invokes next() to reach metrics().',
        statusPill: 'INTERCEPT IN',
        statusTone: 'bun',
        codeLines: [3],
        branch: 'Interceptor (in)',
        gate: 'ALLOW',
        handler: 'next()',
      },
      {
        stageIdx: 3,
        title: 'AdminController.metrics() returns JSON',
        caption: 'Handler resolves snapshot payload with HTTP 200.',
        statusPill: 'HANDLER 200',
        statusTone: 'ok',
        codeLines: [6, 7],
        branch: '@Get /metrics',
        gate: 'ALLOW',
        handler: 'metrics()',
      },
      {
        stageIdx: 4,
        title: 'TimingInterceptor sets X-Duration-Ms',
        caption: 'Outbound hook completes response. AppExceptionFilter stays bypassed.',
        statusPill: '200 OK',
        statusTone: 'ok',
        codeLines: [3],
        branch: 'Interceptor (out)',
        gate: 'ALLOW',
        handler: '200 JSON',
      },
    ];
  }

  if (mode === 'guard-403') {
    return [
      {
        stageIdx: 0,
        title: 'Middleware initializes request context',
        caption: 'Global middleware hands the request to the class controller pipeline.',
        statusPill: 'STAGE 1 MW',
        statusTone: 'bun',
        codeLines: [1],
        branch: 'Middleware',
        gate: 'PASS',
        handler: 'pending',
      },
      {
        stageIdx: 1,
        title: 'RoleGuard denies access with 403',
        caption: 'canActivate() returns false. Interceptors and handler are bypassed.',
        statusPill: '403 GUARD DENY',
        statusTone: 'err',
        codeLines: [2],
        branch: '@UseGuard',
        gate: '403 DENY',
        handler: 'bypassed',
      },
      {
        stageIdx: 5,
        title: 'AppExceptionFilter formats 403 JSON',
        caption: 'Detour lands directly on @Catch filter to emit nextrush.error.v1.',
        statusPill: 'FILTER 403',
        statusTone: 'err',
        codeLines: [4],
        branch: '@Catch Filter',
        gate: '403 DENY',
        handler: 'error.v1',
      },
    ];
  }

  return [
    {
      stageIdx: 0,
      title: 'Middleware initializes tracing',
      caption: 'Global middleware attaches request ID and passes control inward.',
      statusPill: 'STAGE 1 MW',
      statusTone: 'bun',
      codeLines: [1],
      branch: 'Middleware',
      gate: 'PASS',
      handler: 'pending',
    },
    {
      stageIdx: 1,
      title: 'RoleGuard authorizes request',
      caption: 'Admin role verified. Execution advances into TimingInterceptor.',
      statusPill: 'GUARD ALLOW',
      statusTone: 'ok',
      codeLines: [2],
      branch: '@UseGuard',
      gate: 'ALLOW',
      handler: 'pending',
    },
    {
      stageIdx: 2,
      title: 'TimingInterceptor wraps handler call',
      caption: 'Inbound timing starts before calling metrics().',
      statusPill: 'INTERCEPT IN',
      statusTone: 'bun',
      codeLines: [3],
      branch: 'Interceptor (in)',
      gate: 'ALLOW',
      handler: 'next()',
    },
    {
      stageIdx: 3,
      title: 'metrics() throws unhandled Error',
      caption: 'Outbound interceptor is bypassed and control detours to @Catch filter.',
      statusPill: 'HANDLER THROW',
      statusTone: 'err',
      codeLines: [7],
      branch: '@Get /metrics',
      gate: 'THROW 500',
      handler: 'aborted',
    },
    {
      stageIdx: 5,
      title: 'AppExceptionFilter returns redacted 500',
      caption: 'Stack trace logs server-side while client receives safe 500 JSON.',
      statusPill: 'FILTER 500',
      statusTone: 'err',
      codeLines: [4],
      branch: '@Catch Filter',
      gate: 'REDACTED',
      handler: '500 JSON',
    },
  ];
}

export function ClassPipelineVisualizer() {
  const [mode, setMode] = useState<PipelineScenario>('ok');
  const steps = useMemo(() => buildPipeSteps(mode), [mode]);
  const [stepIdx, setStepIdx] = useState(() => buildPipeSteps('ok').length - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const safeIdx = Math.min(stepIdx, steps.length - 1);
  const current = steps[safeIdx] ?? steps[0];

  useEffect(() => {
    if (!playing || safeIdx >= steps.length - 1) return;
    const ms = Math.round(950 / speed);
    const id = window.setTimeout(() => {
      const next = Math.min(steps.length - 1, safeIdx + 1);
      setStepIdx(next);
      if (next >= steps.length - 1) {
        setPlaying(false);
      }
    }, ms);
    return () => window.clearTimeout(id);
  }, [playing, speed, mode, safeIdx, steps.length]);

  const switchMode = useCallback((next: PipelineScenario) => {
    const nextSteps = buildPipeSteps(next);
    setMode(next);
    setPlaying(false);
    setStepIdx(nextSteps.length - 1);
  }, []);

  const stepperItems: readonly PipelineStepItem[] = useMemo(() => {
    const visitedStages = new Set(steps.slice(0, safeIdx + 1).map((s) => s.stageIdx));
    return STAGES.map((st, idx) => {
      const skipped =
        (mode === 'guard-403' && idx >= 2 && idx <= 4) ||
        (mode === 'handler-500' && idx === 4) ||
        (mode === 'ok' && idx === 5);

      let state: StepState = 'pending';
      if (skipped) {
        state = 'bypassed';
      } else if (idx === current.stageIdx) {
        state = current.statusTone === 'err' ? 'error' : 'active';
      } else if (visitedStages.has(idx)) {
        const prevStep = steps.find((s) => s.stageIdx === idx);
        state = prevStep?.statusTone === 'err' ? 'error' : 'done';
      }

      return {
        id: st.id,
        label: st.label,
        sub: st.sub,
        detail: st.detail,
        state,
      };
    });
  }, [mode, steps, safeIdx, current]);

  const detour: PipelineDetour | null = useMemo(() => {
    if (mode === 'guard-403' && safeIdx >= 1) {
      return {
        fromIndex: 1,
        toIndex: 5,
        label: '403 Guard Deny',
        tone: 'err',
      };
    }
    if (mode === 'handler-500' && safeIdx >= 3) {
      return {
        fromIndex: 3,
        toIndex: 5,
        label: '500 Throw Detour',
        tone: 'warn',
      };
    }
    return null;
  }, [mode, safeIdx]);

  const telemetry: readonly TraceTelemetryField[] = [
    { label: 'Stage', value: current.branch, tone: 'cls' },
    { label: 'Gate', value: current.gate, tone: current.statusTone === 'err' ? 'err' : 'ok' },
    { label: 'Handler', value: current.handler, tone: 'neutral' },
    { label: 'Track', value: 'nextrush/class', tone: 'cls' },
  ];

  const handleCodeLineSelect = useCallback(
    (lineNumber: number) => {
      if (lineNumber === 2 || lineNumber === 4) switchMode('guard-403');
      else if (lineNumber === 7) switchMode('handler-500');
      else switchMode('ok');
    },
    [switchMode],
  );

  const handleStepperSelect = useCallback(
    (stageIndex: number) => {
      const matchIdx = steps.findIndex((s) => s.stageIdx === stageIndex);
      if (matchIdx >= 0) {
        setPlaying(false);
        setStepIdx(matchIdx);
      }
    },
    [steps],
  );

  return (
    <VisualStage
      layout="stacked"
      ruleSummary="Fixed decorator order: Middleware -> @UseGuard -> Interceptor (in) -> Handler -> Interceptor (out), with direct detour to @Catch Filter on denial or throw."
      trackLabel="@ Class-Based · Pipeline"
      trackTone="cls"
      stepIndex={safeIdx}
      totalSteps={steps.length}
      stepTitle={current.title}
      stepCaption={current.caption}
      statusPill={current.statusPill}
      statusTone={current.statusTone}
      telemetry={telemetry}
      playing={playing}
      speed={speed}
      onPrev={() => {
        setPlaying(false);
        setStepIdx(Math.max(0, safeIdx - 1));
      }}
      onNext={() => {
        setPlaying(false);
        setStepIdx(Math.min(steps.length - 1, safeIdx + 1));
      }}
      onTogglePlay={() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setStepIdx((prev) => (prev + 1) % steps.length);
          return;
        }
        if (playing) {
          setPlaying(false);
        } else {
          setStepIdx(0);
          setPlaying(true);
        }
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
      onCodeLineSelect={handleCodeLineSelect}
      invariantText="A denied @UseGuard check skips every @UseInterceptor hook and jumps straight to @UseFilter."
      invariantActionLabel="Run 403 guard deny"
      onInvariantAction={() => switchMode('guard-403')}
      controls={
        <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
          <legend className="sr-only">Class pipeline scenario</legend>
          <button
            type="button"
            aria-pressed={mode === 'ok'}
            onClick={() => switchMode('ok')}
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
            style={{
              borderColor: mode === 'ok' ? 'var(--ds-ok)' : 'var(--ds-line)',
              backgroundColor: mode === 'ok' ? 'var(--ds-ok-wash)' : 'var(--ds-page)',
              color: mode === 'ok' ? 'var(--ds-ok-text)' : 'var(--ds-fg-secondary)',
            }}
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            200 Full path
          </button>
          <button
            type="button"
            aria-pressed={mode === 'guard-403'}
            onClick={() => switchMode('guard-403')}
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
            style={{
              borderColor: mode === 'guard-403' ? 'var(--ds-err)' : 'var(--ds-line)',
              backgroundColor: mode === 'guard-403' ? 'var(--ds-err-wash)' : 'var(--ds-page)',
              color: mode === 'guard-403' ? 'var(--ds-err-text)' : 'var(--ds-fg-secondary)',
            }}
          >
            <ShieldAlert className="size-3.5" aria-hidden="true" />
            Guard 403 deny
          </button>
          <button
            type="button"
            aria-pressed={mode === 'handler-500'}
            onClick={() => switchMode('handler-500')}
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
            style={{
              borderColor: mode === 'handler-500' ? 'var(--ds-warn)' : 'var(--ds-line)',
              backgroundColor: mode === 'handler-500' ? 'var(--ds-warn-wash)' : 'var(--ds-page)',
              color: mode === 'handler-500' ? 'var(--ds-warn-text)' : 'var(--ds-fg-secondary)',
            }}
          >
            <Zap className="size-3.5" aria-hidden="true" />
            Handler throw 500
          </button>
        </fieldset>
      }
      canvas={
        <PipelineStepper
          variant="pipeline"
          steps={stepperItems}
          detour={detour}
          selectedIndex={current.stageIdx}
          onSelectStep={handleStepperSelect}
          label="Class controller execution pipeline"
        />
      }
    />
  );
}

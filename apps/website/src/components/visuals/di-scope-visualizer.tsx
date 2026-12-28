'use client';

import { Box, Layers } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { type StageCodeLine, type TraceTelemetryField, VisualStage } from './visual-stage';

type ScopeMode = 'singleton' | 'request';

interface DiStep {
  readonly phase: 'boot' | 'inject' | 'req1' | 'req3' | 'dispose';
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly activeReqs: readonly number[];
  readonly telemetry: readonly TraceTelemetryField[];
  readonly codeLines: readonly number[];
}

function buildDiCode(scope: ScopeMode): readonly StageCodeLine[] {
  return [
    { n: 1, text: "import { Controller, Injectable } from 'nextrush/class';" },
    {
      n: 2,
      text:
        scope === 'singleton'
          ? "@Injectable({ scope: 'singleton' })"
          : "@Injectable({ scope: 'request' })",
    },
    { n: 3, text: 'export class UsersService {' },
    {
      n: 4,
      text:
        scope === 'singleton'
          ? '  readonly pool = createDbPool();'
          : '  onRequestEnd() { this.auditBuffer.flush(); }',
    },
    { n: 5, text: '}' },
    { n: 6, text: "@Controller('/users')" },
    { n: 7, text: 'export class UsersController {' },
    { n: 8, text: '  static readonly inject = [UsersService] as const;' },
    { n: 9, text: '  constructor(private readonly users: UsersService) {}' },
    { n: 10, text: '}' },
  ];
}

function buildDiSteps(scope: ScopeMode): readonly DiStep[] {
  if (scope === 'singleton') {
    return [
      {
        phase: 'boot',
        title: 'Container reads static readonly inject',
        caption: 'Dependencies resolve from static arrays with zero reflect-metadata.',
        statusPill: 'BOOT',
        statusTone: 'bun',
        activeReqs: [],
        telemetry: [
          { label: 'Scope', value: 'singleton', tone: 'cls' },
          { label: 'Instances', value: '0' },
          { label: 'Disposed', value: '0' },
          { label: 'Metadata', value: 'static inject' },
        ],
        codeLines: [6, 7, 8],
      },
      {
        phase: 'inject',
        title: 'Creates one shared UsersService (#1)',
        caption: 'Built once at boot and cached in the root container.',
        statusPill: '1 INSTANCE',
        statusTone: 'bun',
        activeReqs: [],
        telemetry: [
          { label: 'Scope', value: 'singleton', tone: 'cls' },
          { label: 'Instances', value: '1 (#1)', tone: 'ok' },
          { label: 'Disposed', value: '0' },
          { label: 'State safety', value: 'shared memory' },
        ],
        codeLines: [2, 3, 4, 9],
      },
      {
        phase: 'req1',
        title: 'Request #1 reuses UsersService #1',
        caption: 'Zero per-request allocation; points directly to #1.',
        statusPill: 'REQ #1 -> #1',
        statusTone: 'ok',
        activeReqs: [0],
        telemetry: [
          { label: 'Active reqs', value: '1 (Ada)' },
          { label: 'Instances', value: '1 (#1)', tone: 'ok' },
          { label: 'Allocations', value: '0 per req', tone: 'bun' },
          { label: 'Disposed', value: '0' },
        ],
        codeLines: [9],
      },
      {
        phase: 'req3',
        title: '3 concurrent requests share Instance #1',
        caption: 'All requests share one DB pool. Keep user data on ctx.state.',
        statusPill: '3 REQS -> 1 SHARED',
        statusTone: 'ok',
        activeReqs: [0, 1, 2],
        telemetry: [
          { label: 'Active reqs', value: '3 concurrent' },
          { label: 'Instances', value: '1 (#1)', tone: 'ok' },
          { label: 'User fields', value: 'use ctx.state', tone: 'warn' },
          { label: 'Disposed', value: '0' },
        ],
        codeLines: [2, 4],
      },
      {
        phase: 'dispose',
        title: 'Instance #1 stays warm until shutdown',
        caption: 'Responses end, but the singleton remains cached in memory.',
        statusPill: 'WARM CACHE',
        statusTone: 'ok',
        activeReqs: [],
        telemetry: [
          { label: 'Active reqs', value: '0' },
          { label: 'Instances', value: '1 (warm)', tone: 'cls' },
          { label: 'Disposed', value: 'at shutdown' },
          { label: 'Leaks', value: '0', tone: 'ok' },
        ],
        codeLines: [2, 4],
      },
    ];
  }

  return [
    {
      phase: 'boot',
      title: 'Registers Request-Scoped blueprint',
      caption: 'Nothing instantiates at startup when scope is request.',
      statusPill: 'BOOT · LAZY',
      statusTone: 'bun',
      activeReqs: [],
      telemetry: [
        { label: 'Scope', value: 'request', tone: 'bun' },
        { label: 'Instances', value: '0' },
        { label: 'Disposed', value: '0' },
        { label: 'Metadata', value: 'static inject' },
      ],
      codeLines: [2, 8],
    },
    {
      phase: 'req1',
      title: 'Request #1 allocates isolated Instance #1',
      caption: 'Ada receives a dedicated service instance for Request #1.',
      statusPill: 'REQ #1 -> #1',
      statusTone: 'bun',
      activeReqs: [0],
      telemetry: [
        { label: 'Active reqs', value: '1 (Ada)' },
        { label: 'Instances', value: '1 isolated', tone: 'bun' },
        { label: 'Cross-req leak', value: 'impossible', tone: 'ok' },
        { label: 'Disposed', value: '0' },
      ],
      codeLines: [2, 3, 9],
    },
    {
      phase: 'req3',
      title: '3 requests get 3 isolated instances',
      caption: 'Ada (#1), Grace (#2), and Alan (#3) never share mutable fields.',
      statusPill: '3 ISOLATED',
      statusTone: 'ok',
      activeReqs: [0, 1, 2],
      telemetry: [
        { label: 'Active reqs', value: '3 concurrent' },
        { label: 'Instances', value: '3 (#1, #2, #3)', tone: 'bun' },
        { label: 'Isolation', value: 'per request', tone: 'ok' },
        { label: 'Disposed', value: '0' },
      ],
      codeLines: [2, 3, 9],
    },
    {
      phase: 'dispose',
      title: 'onRequestEnd() frees all 3 instances',
      caption: 'Each scoped container flushes resources when its response ends.',
      statusPill: 'DISPOSED · 0 LEAKS',
      statusTone: 'ok',
      activeReqs: [],
      telemetry: [
        { label: 'Active reqs', value: '0' },
        { label: 'Instances', value: '0 remaining' },
        { label: 'Disposed', value: '3 / 3 freed', tone: 'ok' },
        { label: 'Hook', value: 'onRequestEnd()', tone: 'ok' },
      ],
      codeLines: [4],
    },
  ];
}

const REQUESTS = [
  { id: 'Req #1', user: 'Ada', y: 58 },
  { id: 'Req #2', user: 'Grace', y: 128 },
  { id: 'Req #3', user: 'Alan', y: 198 },
] as const;

export function DiScopeVisualizer() {
  const [scope, setScope] = useState<ScopeMode>('request');
  const steps = useMemo(() => buildDiSteps(scope), [scope]);
  const codeLines = useMemo(() => buildDiCode(scope), [scope]);
  const [stepIdx, setStepIdx] = useState(() => steps.length - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const safeIdx = Math.min(stepIdx, steps.length - 1);
  const current = steps[safeIdx] ?? steps[0];

  useEffect(() => {
    if (!playing) return;
    if (safeIdx >= steps.length - 1) {
      const stopId = window.setTimeout(() => setPlaying(false), 0);
      return () => window.clearTimeout(stopId);
    }
    const ms = Math.round(950 / speed);
    const id = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(steps.length - 1, prev + 1));
    }, ms);
    return () => window.clearTimeout(id);
  }, [playing, speed, scope, safeIdx, steps.length]);

  const switchScope = useCallback((next: ScopeMode) => {
    const nextSteps = buildDiSteps(next);
    setPlaying(false);
    setScope(next);
    setStepIdx(nextSteps.length - 1);
  }, []);

  const disposed = current.phase === 'dispose' && scope === 'request';
  const showSingleInstance = scope === 'singleton' && current.phase !== 'boot';

  return (
    <VisualStage
      layout="stacked"
      ruleSummary="Singleton creates one shared instance at boot. Request scope creates one isolated instance per HTTP request and calls onRequestEnd() at response end."
      trackLabel="@ Class-Based · DI"
      trackTone="cls"
      stepIndex={safeIdx}
      totalSteps={steps.length}
      stepTitle={current.title}
      stepCaption={current.caption}
      statusPill={current.statusPill}
      statusTone={current.statusTone}
      telemetry={current.telemetry}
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
          return;
        }
        setStepIdx(0);
        setPlaying(true);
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
      codeFile="src/users.controller.ts"
      codeLines={codeLines}
      activeCodeLines={current.codeLines}
      invariantText="Never store per-user state on a Singleton field. Use Request scope or ctx.state for request-local data."
      invariantActionLabel={scope === 'singleton' ? 'Inspect Request Scope' : 'Inspect Singleton'}
      onInvariantAction={() => switchScope(scope === 'singleton' ? 'request' : 'singleton')}
      controls={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
            <legend className="sr-only">Choose DI container scope</legend>
            <button
              type="button"
              aria-pressed={scope === 'singleton'}
              onClick={() => switchScope('singleton')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: scope === 'singleton' ? 'var(--ds-cls)' : 'var(--ds-line)',
                backgroundColor: scope === 'singleton' ? 'var(--ds-cls-wash)' : 'var(--ds-page)',
                color: scope === 'singleton' ? 'var(--ds-cls-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Box className="size-3.5" aria-hidden="true" />
              Singleton (1 shared)
            </button>
            <button
              type="button"
              aria-pressed={scope === 'request'}
              onClick={() => switchScope('request')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: scope === 'request' ? 'var(--ds-bun)' : 'var(--ds-line)',
                backgroundColor: scope === 'request' ? 'var(--ds-bun-wash)' : 'var(--ds-page)',
                color: scope === 'request' ? 'var(--ds-bun-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Layers className="size-3.5" aria-hidden="true" />
              Request scope (isolated + disposed)
            </button>
          </fieldset>

          <span className="rounded-md border border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--ds-cls-text)]">
            Zero reflect-metadata
          </span>
        </div>
      }
      canvas={
        <div className="ds-thin-scroll w-full overflow-x-auto rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-2.5">
          <svg
            viewBox="0 0 652 256"
            className="block h-auto w-full min-w-[540px]"
            role="img"
            aria-label={`Dependency injection ${scope} scope diagram at ${current.title}`}
          >
            <text
              x="76"
              y="22"
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-muted)"
            >
              REQUESTS
            </text>
            <text
              x="294"
              y="22"
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-muted)"
            >
              CONTROLLER
            </text>
            <text
              x="533"
              y="22"
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-muted)"
            >
              CONTAINER ({scope.toUpperCase()})
            </text>

            {REQUESTS.map((req, idx) => {
              const active = current.activeReqs.includes(idx);
              const targetY = scope === 'singleton' ? 128 : req.y;
              return (
                <g key={req.id}>
                  <path
                    d={`M 138 ${req.y} C 174 ${req.y}, 174 128, 210 128`}
                    fill="none"
                    stroke={active ? 'var(--ds-cls)' : 'var(--ds-line-strong)'}
                    strokeWidth={active ? 2.4 : 1.3}
                    opacity={active ? 1 : 0.35}
                  />
                  <path
                    d={`M 378 128 C 404 128, 404 ${targetY}, 430 ${targetY}`}
                    fill="none"
                    stroke={
                      active
                        ? scope === 'singleton'
                          ? 'var(--ds-cls)'
                          : 'var(--ds-bun)'
                        : 'var(--ds-line-strong)'
                    }
                    strokeWidth={active ? 2.4 : 1.3}
                    strokeDasharray={disposed ? '5 4' : undefined}
                    opacity={active ? 1 : 0.3}
                  />

                  <rect
                    x="14"
                    y={req.y - 21}
                    width="124"
                    height="42"
                    rx="10"
                    fill={active ? 'var(--ds-cls-wash)' : 'var(--ds-card)'}
                    stroke={active ? 'var(--ds-cls)' : 'var(--ds-line-strong)'}
                    strokeWidth={active ? 2 : 1.3}
                  />
                  <text
                    x="76"
                    y={req.y - 2}
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="700"
                    fontFamily="var(--ds-font-mono)"
                    fill={active ? 'var(--ds-cls-text)' : 'var(--ds-fg)'}
                  >
                    {req.id}
                  </text>
                  <text
                    x="76"
                    y={req.y + 14}
                    textAnchor="middle"
                    fontSize="12"
                    fontFamily="var(--ds-font-mono)"
                    fill="var(--ds-fg-muted)"
                  >
                    {req.user}
                  </text>
                </g>
              );
            })}

            <rect
              x="210"
              y="78"
              width="168"
              height="100"
              rx="12"
              fill={current.phase === 'boot' ? 'var(--ds-cls-wash)' : 'var(--ds-card)'}
              stroke="var(--ds-cls)"
              strokeWidth={current.phase === 'boot' ? 2.4 : 1.6}
            />
            <text
              x="294"
              y="108"
              textAnchor="middle"
              fontSize="13"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-cls-text)"
            >
              UsersController
            </text>
            <text
              x="294"
              y="132"
              textAnchor="middle"
              fontSize="12"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-secondary)"
            >
              static inject =
            </text>
            <text
              x="294"
              y="152"
              textAnchor="middle"
              fontSize="12"
              fontWeight="600"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg)"
            >
              [UsersService]
            </text>

            {scope === 'singleton' ? (
              <g opacity={showSingleInstance ? 1 : 0.4}>
                <rect
                  x="430"
                  y="78"
                  width="206"
                  height="100"
                  rx="12"
                  fill={showSingleInstance ? 'var(--ds-cls-wash)' : 'var(--ds-card)'}
                  stroke={showSingleInstance ? 'var(--ds-cls)' : 'var(--ds-line-strong)'}
                  strokeWidth={showSingleInstance ? 2.4 : 1.3}
                />
                <text
                  x="533"
                  y="110"
                  textAnchor="middle"
                  fontSize="14"
                  fontWeight="700"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-cls-text)"
                >
                  UsersService #1
                </text>
                <text
                  x="533"
                  y="134"
                  textAnchor="middle"
                  fontSize="12"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-secondary)"
                >
                  {current.activeReqs.length > 0
                    ? `Serving ${current.activeReqs.length} reqs`
                    : showSingleInstance
                      ? 'Cached in memory'
                      : 'Pending boot'}
                </text>
                <text
                  x="533"
                  y="156"
                  textAnchor="middle"
                  fontSize="12"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-muted)"
                >
                  1 shared object
                </text>
              </g>
            ) : (
              REQUESTS.map((req, idx) => {
                const active = current.activeReqs.includes(idx);
                return (
                  <g key={`inst-${req.id}`}>
                    <rect
                      x="430"
                      y={req.y - 22}
                      width="206"
                      height="44"
                      rx="10"
                      fill={
                        disposed
                          ? 'var(--ds-ok-wash)'
                          : active
                            ? 'var(--ds-bun-wash)'
                            : 'var(--ds-card)'
                      }
                      stroke={
                        disposed
                          ? 'var(--ds-ok)'
                          : active
                            ? 'var(--ds-bun)'
                            : 'var(--ds-line-strong)'
                      }
                      strokeWidth={active || disposed ? 2 : 1.3}
                      strokeDasharray={disposed ? '5 3' : undefined}
                      opacity={current.phase === 'boot' ? 0.35 : 1}
                    />
                    <text
                      x="533"
                      y={req.y - 2}
                      textAnchor="middle"
                      fontSize="13"
                      fontWeight="700"
                      fontFamily="var(--ds-font-mono)"
                      fill={
                        disposed
                          ? 'var(--ds-ok-text)'
                          : active
                            ? 'var(--ds-bun-text)'
                            : 'var(--ds-fg)'
                      }
                    >
                      UsersService #{idx + 1}
                    </text>
                    <text
                      x="533"
                      y={req.y + 15}
                      textAnchor="middle"
                      fontSize="11"
                      fontFamily="var(--ds-font-mono)"
                      fill="var(--ds-fg-muted)"
                    >
                      {disposed
                        ? 'onRequestEnd() freed'
                        : active
                          ? `Isolated (${req.user})`
                          : 'Not allocated'}
                    </text>
                  </g>
                );
              })
            )}
          </svg>
        </div>
      }
    />
  );
}

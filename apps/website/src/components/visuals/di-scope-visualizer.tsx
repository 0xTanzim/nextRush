'use client';

import { Box, Layers } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type PredictChallengeConfig,
  type StageCodeLine,
  VisualStage,
  useConceptMastery,
} from './visual-stage';

type ScopeMode = 'singleton' | 'request';

interface DiStep {
  readonly phase: 'boot' | 'inject' | 'req1' | 'req3' | 'dispose';
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly activeReqs: readonly number[];
  readonly codeLines: readonly number[];
}

function buildDiCode(scope: ScopeMode): readonly StageCodeLine[] {
  return [
    { n: 1, text: "import { Controller, Get, Injectable } from 'nextrush/class';" },
    { n: 2, text: '' },
    {
      n: 3,
      text:
        scope === 'singleton'
          ? "@Injectable({ scope: 'singleton' })"
          : "@Injectable({ scope: 'request' })",
    },
    { n: 4, text: 'export class UsersService {' },
    {
      n: 5,
      text:
        scope === 'singleton'
          ? '  readonly pool = createDbPool(); // shared once'
          : '  onDispose() { this.auditBuffer.flush(); }',
    },
    { n: 6, text: '}' },
    { n: 7, text: '' },
    { n: 8, text: "@Controller('/users')" },
    { n: 9, text: 'export class UsersController {' },
    { n: 10, text: '  static readonly inject = [UsersService] as const;' },
    { n: 11, text: '  constructor(private readonly users: UsersService) {}' },
    { n: 12, text: '}' },
  ];
}

function buildDiSteps(scope: ScopeMode): readonly DiStep[] {
  if (scope === 'singleton') {
    return [
      {
        phase: 'boot',
        title: 'Container reads static readonly inject',
        caption:
          'At startup, NextRush reads UsersController.inject directly — zero reflect-metadata or TypeScript emitDecoratorMetadata needed!',
        statusPill: 'BOOT · ZERO REFLECT',
        statusTone: 'bun',
        activeReqs: [],
        codeLines: [8, 9, 10],
      },
      {
        phase: 'inject',
        title: 'Creates ONE shared UsersService (#1)',
        caption:
          'Singleton scope builds UsersService #1 once and caches it inside the root container (ideal for DB pools & config).',
        statusPill: '1 INSTANCE CREATED',
        statusTone: 'bun',
        activeReqs: [],
        codeLines: [3, 4, 5, 11],
      },
      {
        phase: 'req1',
        title: 'Request #1 (Ada) reuses Instance #1',
        caption: 'No new allocation! Request #1 points straight to the shared UsersService #1.',
        statusPill: 'REQ #1 → #1',
        statusTone: 'ok',
        activeReqs: [0],
        codeLines: [11],
      },
      {
        phase: 'req3',
        title: 'Requests #1, #2 & #3 all share Instance #1',
        caption:
          'Zero per-request GC pressure — all 3 concurrent requests share one DB pool. Warning: never store per-user data on "this"!',
        statusPill: '3 REQS → 1 SHARED',
        statusTone: 'ok',
        activeReqs: [0, 1, 2],
        codeLines: [3, 5],
      },
      {
        phase: 'dispose',
        title: 'Instance #1 stays warm until shutdown',
        caption:
          'Requests finish, but Singleton #1 stays alive in memory for the next request until app shutdown.',
        statusPill: 'KEPT ALIVE · WARM',
        statusTone: 'ok',
        activeReqs: [],
        codeLines: [3, 5],
      },
    ];
  }

  return [
    {
      phase: 'boot',
      title: 'Container registers Request-Scoped blueprint',
      caption:
        'UsersController declares static readonly inject = [UsersService]. Because scope is "request", nothing is instantiated at boot.',
      statusPill: 'BOOT · LAZY BLUEPRINT',
      statusTone: 'bun',
      activeReqs: [],
      codeLines: [3, 10],
    },
    {
      phase: 'req1',
      title: 'Request #1 spawns isolated Instance #1',
      caption:
        'When Ada hits /users, NextRush creates a fresh UsersService #1 scoped strictly to Request #1 — zero cross-user leakage.',
      statusPill: 'REQ #1 → FRESH #1',
      statusTone: 'bun',
      activeReqs: [0],
      codeLines: [3, 4, 11],
    },
    {
      phase: 'req3',
      title: '3 concurrent requests → 3 isolated instances',
      caption:
        'Ada (#1), Grace (#2), and Alan (#3) each get their own private service instance simultaneously.',
      statusPill: '3 ISOLATED SCOPES',
      statusTone: 'ok',
      activeReqs: [0, 1, 2],
      codeLines: [3, 4, 11],
    },
    {
      phase: 'dispose',
      title: 'Responses end → onDispose() cleans all 3!',
      caption:
        'As each Response finishes, NextRush runs onDispose() and frees the scoped container automatically — zero memory leaks.',
      statusPill: 'DISPOSED · 0 LEAKS',
      statusTone: 'ok',
      activeReqs: [],
      codeLines: [5],
    },
  ];
}

const REQUESTS = [
  { id: 'Req #1', user: 'Ada', y: 52 },
  { id: 'Req #2', user: 'Grace', y: 122 },
  { id: 'Req #3', user: 'Alan', y: 192 },
] as const;

export function DiScopeVisualizer({
  solved: solvedProp,
  onSolved: onSolvedProp,
}: {
  readonly solved?: boolean;
  readonly onSolved?: () => void;
}) {
  const mastery = useConceptMastery();
  const solved = solvedProp ?? mastery.mastered.includes('di');
  const onSolved = useCallback(() => {
    if (onSolvedProp) onSolvedProp();
    else mastery.unlock('di');
  }, [onSolvedProp, mastery]);

  const [scope, setScope] = useState<ScopeMode>('singleton');
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const steps = useMemo(() => buildDiSteps(scope), [scope]);
  const codeLines = useMemo(() => buildDiCode(scope), [scope]);
  const safeIdx = Math.min(stepIdx, steps.length - 1);
  const current = steps[safeIdx] ?? steps[0];

  useEffect(() => {
    if (!playing) return;
    const ms = Math.round(1200 / speed);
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

  const switchScope = useCallback((next: ScopeMode, autoPlay: boolean) => {
    setScope(next);
    setStepIdx(0);
    if (autoPlay && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }, []);

  const predictConfig: PredictChallengeConfig = useMemo(
    () => ({
      prompt:
        'You store the logged-in user on "this.currentUser" inside a Singleton service. What happens when Ada and Grace call the API at the same time?',
      options: [
        {
          id: 'leak',
          label: 'Grace overwrites Ada’s user — use Request scope or ctx.state!',
          feedback:
            'Because a Singleton is ONE shared object across all requests, mutable per-user fields collide. Switch to Request scope for isolated per-request state!',
        },
        {
          id: 'safe',
          label: 'Safe — each request gets its own copy of "this"',
          feedback:
            'Only Request-scoped services allocate a fresh instance per request. Singletons share one single object in memory!',
        },
      ],
      correctId: 'leak',
      onRevealProof: () => switchScope('request', true),
    }),
    [switchScope],
  );

  const disposed = current.phase === 'dispose' && scope === 'request';
  const showSingleInstance = scope === 'singleton' && current.phase !== 'boot';

  return (
    <VisualStage
      analogy="Think of DI Scopes like a restaurant — Singleton is one shared kitchen for every table; Request scope gives each guest a fresh plate and washes it afterward."
      trackLabel="@ Class-Based · DI"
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
      codeFile="src/users.controller.ts"
      codeLines={codeLines}
      activeCodeLines={current.codeLines}
      predict={predictConfig}
      solved={solved}
      onSolved={onSolved}
      controls={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
            <legend className="sr-only">Choose DI container scope</legend>
            <button
              type="button"
              aria-pressed={scope === 'singleton'}
              onClick={() => switchScope('singleton', true)}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: scope === 'singleton' ? 'var(--ds-cls)' : 'var(--ds-line)',
                backgroundColor: scope === 'singleton' ? 'var(--ds-cls-wash)' : 'var(--ds-page)',
                color: scope === 'singleton' ? 'var(--ds-cls-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Box className="size-3.5" aria-hidden="true" />
              Singleton (1 Shared)
            </button>
            <button
              type="button"
              aria-pressed={scope === 'request'}
              onClick={() => switchScope('request', true)}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: scope === 'request' ? 'var(--ds-bun)' : 'var(--ds-line)',
                backgroundColor: scope === 'request' ? 'var(--ds-bun-wash)' : 'var(--ds-page)',
                color: scope === 'request' ? 'var(--ds-bun-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Layers className="size-3.5" aria-hidden="true" />
              Request Scope (Fresh + Disposed)
            </button>
          </fieldset>

          <span className="rounded-md border border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--ds-cls-text)]">
            Zero reflect-metadata
          </span>
        </div>
      }
      inspectorExtra={
        <div className="flex flex-wrap gap-2 font-mono text-[11px]">
          <span className="rounded bg-[var(--ds-card)] px-2 py-0.5 text-[var(--ds-fg-muted)]">
            Active instances:{' '}
            <strong className="text-[var(--ds-fg)]">
              {scope === 'singleton'
                ? showSingleInstance
                  ? '1'
                  : '0'
                : current.activeReqs.length}
            </strong>
          </span>
          <span className="rounded bg-[var(--ds-card)] px-2 py-0.5 text-[var(--ds-fg-muted)]">
            Disposed:{' '}
            <strong className="text-[var(--ds-ok-text)]">{disposed ? '3 / 3 ✓' : '0'}</strong>
          </span>
        </div>
      }
      canvas={
        <div className="w-full overflow-hidden rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-2.5">
          <svg
            viewBox="0 0 600 244"
            className="block h-auto w-full"
            role="img"
            aria-label={`Dependency injection ${scope} scope diagram at step ${current.title}`}
          >
            <text
              x="72"
              y="22"
              textAnchor="middle"
              fontSize="10"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-subtle)"
            >
              INCOMING REQUESTS
            </text>
            <text
              x="275"
              y="22"
              textAnchor="middle"
              fontSize="10"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-subtle)"
            >
              CONTROLLER WIRING
            </text>
            <text
              x="492"
              y="22"
              textAnchor="middle"
              fontSize="10"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-subtle)"
            >
              DI CONTAINER ({scope.toUpperCase()})
            </text>

            {REQUESTS.map((req, idx) => {
              const active = current.activeReqs.includes(idx);
              const targetY = scope === 'singleton' ? 122 : req.y;
              return (
                <g key={req.id}>
                  <path
                    d={`M 130 ${req.y} C 165 ${req.y}, 165 122, 198 122`}
                    fill="none"
                    stroke={active ? 'var(--ds-cls)' : 'var(--ds-line-strong)'}
                    strokeWidth={active ? 2.4 : 1.2}
                    opacity={active ? 1 : 0.35}
                    className="transition-all duration-300"
                  />
                  <path
                    d={`M 352 122 C 378 122, 378 ${targetY}, 406 ${targetY}`}
                    fill="none"
                    stroke={
                      active
                        ? scope === 'singleton'
                          ? 'var(--ds-cls)'
                          : 'var(--ds-bun)'
                        : 'var(--ds-line-strong)'
                    }
                    strokeWidth={active ? 2.4 : 1.2}
                    strokeDasharray={disposed ? '4 4' : undefined}
                    opacity={active ? 1 : 0.3}
                    className="transition-all duration-300"
                  />

                  <rect
                    x="14"
                    y={req.y - 18}
                    width="116"
                    height="36"
                    rx="9"
                    fill={active ? 'var(--ds-cls-wash)' : 'var(--ds-card)'}
                    stroke={active ? 'var(--ds-cls)' : 'var(--ds-line-strong)'}
                    strokeWidth={active ? 2 : 1.2}
                  />
                  <text
                    x="72"
                    y={req.y - 2}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="var(--ds-font-mono)"
                    fill={active ? 'var(--ds-cls-text)' : 'var(--ds-fg)'}
                  >
                    {req.id}
                  </text>
                  <text
                    x="72"
                    y={req.y + 12}
                    textAnchor="middle"
                    fontSize="10"
                    fontFamily="var(--ds-font-mono)"
                    fill="var(--ds-fg-muted)"
                  >
                    user: {req.user}
                  </text>
                </g>
              );
            })}

            <rect
              x="198"
              y="76"
              width="154"
              height="92"
              rx="12"
              fill={current.phase === 'boot' ? 'var(--ds-cls-wash)' : 'var(--ds-card)'}
              stroke="var(--ds-cls)"
              strokeWidth={current.phase === 'boot' ? 2.4 : 1.6}
            />
            <text
              x="275"
              y="104"
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-cls-text)"
            >
              UsersController
            </text>
            <text
              x="275"
              y="126"
              textAnchor="middle"
              fontSize="10"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-secondary)"
            >
              static inject =
            </text>
            <text
              x="275"
              y="144"
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="600"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg)"
            >
              [UsersService]
            </text>

            {scope === 'singleton' ? (
              <g opacity={showSingleInstance ? 1 : 0.4} className="transition-opacity duration-300">
                <rect
                  x="406"
                  y="74"
                  width="176"
                  height="96"
                  rx="12"
                  fill={showSingleInstance ? 'var(--ds-cls-wash)' : 'var(--ds-card)'}
                  stroke={showSingleInstance ? 'var(--ds-cls)' : 'var(--ds-line-strong)'}
                  strokeWidth={showSingleInstance ? 2.4 : 1.3}
                />
                <text
                  x="494"
                  y="104"
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-cls-text)"
                >
                  UsersService #1
                </text>
                <text
                  x="494"
                  y="126"
                  textAnchor="middle"
                  fontSize="10.5"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-secondary)"
                >
                  {current.activeReqs.length > 0
                    ? `Serving ${current.activeReqs.length} req${current.activeReqs.length > 1 ? 's' : ''}`
                    : showSingleInstance
                      ? 'Cached · warm in memory'
                      : 'Waiting for boot...'}
                </text>
                <text
                  x="494"
                  y="148"
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-muted)"
                >
                  1 shared object total
                </text>
              </g>
            ) : (
              REQUESTS.map((req, idx) => {
                const active = current.activeReqs.includes(idx);
                return (
                  <g key={`inst-${req.id}`}>
                    <rect
                      x="406"
                      y={req.y - 20}
                      width="176"
                      height="40"
                      rx="9"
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
                      strokeWidth={active || disposed ? 2 : 1.2}
                      strokeDasharray={disposed ? '4 3' : undefined}
                      opacity={current.phase === 'boot' ? 0.35 : 1}
                    />
                    <text
                      x="494"
                      y={req.y - 2}
                      textAnchor="middle"
                      fontSize="11"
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
                      x="494"
                      y={req.y + 12}
                      textAnchor="middle"
                      fontSize="9.5"
                      fontFamily="var(--ds-font-mono)"
                      fill="var(--ds-fg-muted)"
                    >
                      {disposed
                        ? 'onDispose() ✓ freed'
                        : active
                          ? `Isolated for ${req.user}`
                          : 'Not allocated yet'}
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

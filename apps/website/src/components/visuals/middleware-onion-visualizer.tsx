'use client';

import { ArrowLeftRight, Bug, ShieldAlert, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type PredictChallengeConfig,
  type StageCodeLine,
  VisualStage,
  useConceptMastery,
} from './visual-stage';

type OnionMode = 'ok' | '401' | 'hang';
type OuterOrder = 'logger-first' | 'auth-first';

interface OnionStep {
  readonly ring: number;
  readonly orbX: number;
  readonly orbY: number;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly codeLines: readonly number[];
  readonly logged401?: boolean;
}

function buildOnionCode(order: OuterOrder, mode: OnionMode): readonly StageCodeLine[] {
  const first = order === 'logger-first' ? 'logger' : 'requireAuth';
  const second = order === 'logger-first' ? 'requireAuth' : 'logger';
  return [
    { n: 1, text: `app.use(${first});   // Outer Ring 1` },
    { n: 2, text: `app.use(${second});  // Middle Ring 2` },
    { n: 3, text: 'app.use(rateLimit);   // Inner Ring 3' },
    { n: 4, text: 'async function requireAuth(ctx, next) {' },
    {
      n: 5,
      text:
        mode === '401'
          ? "  if (!ctx.get('authorization')) return ctx.status(401).json({ code: 'UNAUTHORIZED' });"
          : mode === 'hang'
            ? '  // BUG: forgot to call await next() or return a Response!'
            : "  ctx.state.user = verifyToken(ctx.get('authorization'));",
    },
    { n: 6, text: mode === 'hang' ? '  // Request stalls here forever' : '  await next(); // hand control inward' },
    { n: 7, text: '}' },
  ];
}

function buildOnionSteps(order: OuterOrder, mode: OnionMode): readonly OnionStep[] {
  const ring1 = order === 'logger-first' ? 'Logger' : 'Auth';
  const ring2 = order === 'logger-first' ? 'Auth' : 'Logger';

  if (mode === 'ok') {
    return [
      {
        ring: 0,
        orbX: 56,
        orbY: 135,
        title: `${ring1} · runs BEFORE await next()`,
        caption:
          ring1 === 'Logger'
            ? 'Logger starts a timer and attaches x-request-id, then calls await next() to pass control inward.'
            : 'Auth verifies the Bearer token first, attaches ctx.state.user, then calls await next().',
        statusPill: 'INWARD · RING 1',
        statusTone: 'bun',
        codeLines: [1, 6],
      },
      {
        ring: 1,
        orbX: 96,
        orbY: 135,
        title: `${ring2} · runs BEFORE await next()`,
        caption:
          ring2 === 'Auth'
            ? 'Auth validates the Bearer token, attaches ctx.state.user, and passes the packet inward.'
            : 'Logger starts timing here — notice Auth already ran outside of it.',
        statusPill: 'INWARD · RING 2',
        statusTone: 'bun',
        codeLines: [2, 5, 6],
      },
      {
        ring: 2,
        orbX: 136,
        orbY: 135,
        title: 'RateLimit · checks token bucket',
        caption: '98/100 tokens remaining for this IP — RateLimit calls await next() to enter the route handler.',
        statusPill: 'INWARD · RING 3',
        statusTone: 'bun',
        codeLines: [3],
      },
      {
        ring: 3,
        orbX: 180,
        orbY: 135,
        title: 'Handler · builds 200 OK JSON',
        caption: 'Core handler runs once and returns ctx.json({ ok: true }). Now the response unwinds back OUT!',
        statusPill: 'CORE · 200 OK',
        statusTone: 'ok',
        codeLines: [6],
      },
      {
        ring: 2,
        orbX: 224,
        orbY: 135,
        title: 'RateLimit · runs AFTER await next()',
        caption: 'On the way back out, RateLimit stamps X-RateLimit-Remaining: 98 onto the Response.',
        statusPill: 'OUTWARD · RING 3',
        statusTone: 'ok',
        codeLines: [3],
      },
      {
        ring: 1,
        orbX: 264,
        orbY: 135,
        title: `${ring2} · unwinds outward`,
        caption: `${ring2} finishes any code placed below await next() and passes the Response outward.`,
        statusPill: 'OUTWARD · RING 2',
        statusTone: 'ok',
        codeLines: [2, 6],
      },
      {
        ring: 0,
        orbX: 304,
        orbY: 135,
        title: `${ring1} · flushes final 200 OK`,
        caption:
          ring1 === 'Logger'
            ? 'Logger records total elapsed time (2.1ms) and sends the completed 200 OK to the client.'
            : 'Auth finishes unwinding and returns the completed 200 OK to the client.',
        statusPill: 'DONE · 200 OK',
        statusTone: 'ok',
        codeLines: [1],
      },
    ];
  }

  if (mode === '401') {
    if (order === 'logger-first') {
      return [
        {
          ring: 0,
          orbX: 56,
          orbY: 135,
          title: 'Logger · starts timer (Ring 1)',
          caption: 'Because Logger is outermost, it sees EVERY incoming request — including requests that will fail Auth.',
          statusPill: 'INWARD · RING 1',
          statusTone: 'bun',
          codeLines: [1],
        },
        {
          ring: 1,
          orbX: 96,
          orbY: 135,
          title: 'Auth · SHORT-CIRCUIT 401!',
          caption: 'No Authorization header! Auth returns 401 directly without calling next() — RateLimit and Handler never run.',
          statusPill: '401 SHORT-CIRCUIT',
          statusTone: 'err',
          codeLines: [4, 5],
        },
        {
          ring: 0,
          orbX: 304,
          orbY: 135,
          title: 'Logger · still logs the 401!',
          caption: 'The 401 unwinds back out through Logger, so your observability logs capture every unauthorized attempt.',
          statusPill: '401 LOGGED ✓',
          statusTone: 'err',
          codeLines: [1],
          logged401: true,
        },
      ];
    }

    return [
      {
        ring: 0,
        orbX: 56,
        orbY: 135,
        title: 'Auth · SHORT-CIRCUIT 401 at Ring 1!',
        caption: 'Auth is outermost and rejects immediately. Logger (Ring 2), RateLimit, and Handler NEVER execute!',
        statusPill: '401 · LOGGER SKIPPED',
        statusTone: 'err',
        codeLines: [1, 4, 5],
      },
      {
        ring: 0,
        orbX: 304,
        orbY: 135,
        title: '401 returned — invisible in logs!',
        caption: 'Because Logger sat INSIDE Auth, this 401 was never logged. Swap Logger back to Ring 1 to fix it!',
        statusPill: 'UNLOGGED 401',
        statusTone: 'warn',
        codeLines: [1, 2],
        logged401: false,
      },
    ];
  }

  const authRing = order === 'logger-first' ? 1 : 0;
  const authX = order === 'logger-first' ? 96 : 56;
  return [
    ...(order === 'logger-first'
      ? [
          {
            ring: 0,
            orbX: 56,
            orbY: 135,
            title: 'Logger · enters Ring 1',
            caption: 'Logger calls await next() and waits for Auth to finish.',
            statusPill: 'INWARD · RING 1',
            statusTone: 'bun' as const,
            codeLines: [1],
          },
        ]
      : []),
    {
      ring: authRing,
      orbX: authX,
      orbY: 135,
      title: 'STALLED inside Auth — forgot await next()!',
      caption:
        'Auth neither called await next() nor returned a Response. Control never reaches Handler and outer rings never unwind!',
      statusPill: 'BUG · CHAIN HALTED',
      statusTone: 'warn',
      codeLines: [4, 5, 6],
    },
  ];
}

export function MiddlewareOnionVisualizer({
  solved: solvedProp,
  onSolved: onSolvedProp,
}: {
  readonly solved?: boolean;
  readonly onSolved?: () => void;
}) {
  const mastery = useConceptMastery();
  const solved = solvedProp ?? mastery.mastered.includes('onion');
  const onSolved = useCallback(() => {
    if (onSolvedProp) onSolvedProp();
    else mastery.unlock('onion');
  }, [onSolvedProp, mastery]);

  const [order, setOrder] = useState<OuterOrder>('logger-first');
  const [mode, setMode] = useState<OnionMode>('ok');
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const steps = useMemo(() => buildOnionSteps(order, mode), [order, mode]);
  const codeLines = useMemo(() => buildOnionCode(order, mode), [order, mode]);
  const safeIdx = Math.min(stepIdx, steps.length - 1);
  const current = steps[safeIdx] ?? steps[0];

  const ringDefs = useMemo(
    () => [
      {
        label: order === 'logger-first' ? '1. Logger' : '1. Auth',
        rx: 138,
        ry: 108,
        tone: order === 'logger-first' ? 'var(--ds-bun)' : 'var(--ds-cls)',
      },
      {
        label: order === 'logger-first' ? '2. Auth' : '2. Logger',
        rx: 102,
        ry: 80,
        tone: order === 'logger-first' ? 'var(--ds-cls)' : 'var(--ds-bun)',
      },
      { label: '3. RateLimit', rx: 68, ry: 54, tone: 'var(--ds-fn)' },
      { label: 'Handler', rx: 34, ry: 28, tone: 'var(--ds-ok)' },
    ],
    [order],
  );

  useEffect(() => {
    if (!playing) return;
    const ms = Math.round(1100 / speed);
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

  const applyConfig = useCallback((nextOrder: OuterOrder, nextMode: OnionMode, autoPlay: boolean) => {
    setOrder(nextOrder);
    setMode(nextMode);
    setStepIdx(0);
    if (autoPlay && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }, []);

  const jumpToRing = (ringIdx: number) => {
    const match = steps.findIndex((s) => s.ring === ringIdx);
    if (match >= 0) {
      setPlaying(false);
      setStepIdx(match);
    }
  };

  const orbColor =
    current.statusTone === 'err'
      ? 'var(--ds-err)'
      : current.statusTone === 'warn'
        ? 'var(--ds-warn)'
        : current.statusTone === 'ok'
          ? 'var(--ds-ok)'
          : 'var(--ds-bun)';

  const predictConfig: PredictChallengeConfig = useMemo(
    () => ({
      prompt:
        'If Auth is mounted BEFORE Logger (Ring 1 = Auth, Ring 2 = Logger) and rejects with 401, does Logger record that 401?',
      options: [
        {
          id: 'no',
          label: 'No — Logger never even runs!',
          feedback:
            'Because Auth returns early at Ring 1 without calling next(), Ring 2 (Logger) is completely skipped. Always put Logger outermost!',
        },
        {
          id: 'yes',
          label: 'Yes — Logger always runs on responses',
          feedback:
            'Only middleware already entered on the way IN gets to unwind on the way OUT. Put Logger outside Auth to catch 401s.',
        },
      ],
      correctId: 'no',
      onRevealProof: () => applyConfig('auth-first', '401', true),
    }),
    [applyConfig],
  );

  return (
    <VisualStage
      analogy="Think of Middleware like airport security gates — requests walk IN before await next(), and responses walk back OUT in reverse order."
      trackLabel="ƒ Functional · Middleware"
      trackTone="fn"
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
      codeFile="src/middleware/pipeline.ts"
      codeLines={codeLines}
      activeCodeLines={current.codeLines}
      predict={predictConfig}
      solved={solved}
      onSolved={onSolved}
      controls={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
            <legend className="sr-only">Middleware execution scenario</legend>
            <button
              type="button"
              aria-pressed={mode === 'ok'}
              onClick={() => applyConfig(order, 'ok', true)}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === 'ok' ? 'var(--ds-ok)' : 'var(--ds-line)',
                backgroundColor: mode === 'ok' ? 'var(--ds-ok-wash)' : 'var(--ds-page)',
                color: mode === 'ok' ? 'var(--ds-ok-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              200 Happy Path
            </button>
            <button
              type="button"
              aria-pressed={mode === '401'}
              onClick={() => applyConfig(order, '401', true)}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === '401' ? 'var(--ds-err)' : 'var(--ds-line)',
                backgroundColor: mode === '401' ? 'var(--ds-err-wash)' : 'var(--ds-page)',
                color: mode === '401' ? 'var(--ds-err-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              401 Short-Circuit
            </button>
            <button
              type="button"
              aria-pressed={mode === 'hang'}
              onClick={() => applyConfig(order, 'hang', true)}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === 'hang' ? 'var(--ds-warn)' : 'var(--ds-line)',
                backgroundColor: mode === 'hang' ? 'var(--ds-warn-wash)' : 'var(--ds-page)',
                color: mode === 'hang' ? 'var(--ds-warn-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Bug className="size-3.5" aria-hidden="true" />
              Bug: Forgot await next()
            </button>
          </fieldset>

          <button
            type="button"
            onClick={() =>
              applyConfig(order === 'logger-first' ? 'auth-first' : 'logger-first', mode, true)
            }
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] px-3 font-mono text-xs font-semibold text-[var(--ds-cls-text)] hover:brightness-105"
          >
            <ArrowLeftRight className="size-3.5" aria-hidden="true" />
            Order: {order === 'logger-first' ? 'Logger → Auth' : 'Auth → Logger'}
          </button>
        </div>
      }
      inspectorExtra={
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="rounded bg-[var(--ds-card)] px-2 py-0.5 text-[var(--ds-fg-muted)]">
            Ring 1: {order === 'logger-first' ? 'Logger' : 'Auth'}
          </span>
          <span className="rounded bg-[var(--ds-card)] px-2 py-0.5 text-[var(--ds-fg-muted)]">
            Ring 2: {order === 'logger-first' ? 'Auth' : 'Logger'}
          </span>
          {current.logged401 !== undefined ? (
            <span
              className="rounded px-2 py-0.5 font-semibold"
              style={{
                backgroundColor: current.logged401 ? 'var(--ds-ok-wash)' : 'var(--ds-warn-wash)',
                color: current.logged401 ? 'var(--ds-ok-text)' : 'var(--ds-warn-text)',
              }}
            >
              {current.logged401 ? 'Logger saw 401 ✓' : 'Logger MISSED 401!'}
            </span>
          ) : null}
        </div>
      }
      canvas={
        <div className="flex flex-col items-center gap-2 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
          <div className="flex w-full items-center justify-between font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            <span>REQ IN → (before next)</span>
            <span>(after next) → RES OUT</span>
          </div>
          <svg
            viewBox="0 0 360 264"
            className="block h-auto w-full max-w-[420px]"
            role="img"
            aria-label={`Middleware onion diagram currently at ${current.title}`}
          >
            <line
              x1="12"
              y1="135"
              x2="348"
              y2="135"
              stroke="var(--ds-line-strong)"
              strokeWidth="1.2"
              strokeDasharray="4 4"
            />
            {ringDefs.map((ring, idx) => {
              const isActive = idx === current.ring;
              const authIdx = order === 'logger-first' ? 1 : 0;
              const bypassed = (mode === '401' || mode === 'hang') && idx > authIdx;
              const isRejectRing =
                (mode === '401' || mode === 'hang') && idx === authIdx && isActive;
              return (
                <g
                  key={ring.label}
                  onClick={() => !bypassed && jumpToRing(idx)}
                  className={bypassed ? '' : 'cursor-pointer'}
                >
                  <ellipse
                    cx="180"
                    cy="135"
                    rx={ring.rx}
                    ry={ring.ry}
                    fill={
                      isRejectRing
                        ? mode === '401'
                          ? 'var(--ds-err-wash)'
                          : 'var(--ds-warn-wash)'
                        : isActive
                          ? 'var(--ds-elevated)'
                          : 'var(--ds-card)'
                    }
                    stroke={
                      isRejectRing
                        ? mode === '401'
                          ? 'var(--ds-err)'
                          : 'var(--ds-warn)'
                        : isActive
                          ? ring.tone
                          : 'var(--ds-line-strong)'
                    }
                    strokeWidth={isActive ? 2.6 : 1.3}
                    strokeDasharray={bypassed ? '5 4' : undefined}
                    opacity={bypassed ? 0.35 : 1}
                    className="transition-all duration-300"
                  />
                  <text
                    x="180"
                    y={135 - ring.ry + 16}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight={isActive ? 700 : 500}
                    fontFamily="var(--ds-font-mono)"
                    fill={
                      isRejectRing
                        ? mode === '401'
                          ? 'var(--ds-err-text)'
                          : 'var(--ds-warn-text)'
                        : isActive
                          ? 'var(--ds-fg)'
                          : 'var(--ds-fg-muted)'
                    }
                    opacity={bypassed ? 0.5 : 1}
                  >
                    {ring.label}
                  </text>
                </g>
              );
            })}

            {mode === '401' ? (
              <path
                d={
                  order === 'logger-first'
                    ? 'M 96 135 C 96 52, 304 52, 304 135'
                    : 'M 56 135 C 56 26, 304 26, 304 135'
                }
                fill="none"
                stroke="var(--ds-err)"
                strokeWidth="2.2"
                strokeDasharray="6 4"
              />
            ) : null}

            <g
              style={{
                transform: `translate(${current.orbX}px, ${current.orbY}px)`,
                transition: 'transform 360ms cubic-bezier(0.32, 1.28, 0.54, 1)',
              }}
            >
              <circle cx={0} cy={0} r={11} fill={orbColor} opacity={0.25} />
              <circle
                cx={0}
                cy={0}
                r={5.5}
                fill="var(--ds-card)"
                stroke={orbColor}
                strokeWidth={2.4}
              />
            </g>
          </svg>
        </div>
      }
    />
  );
}

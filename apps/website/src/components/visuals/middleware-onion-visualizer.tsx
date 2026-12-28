'use client';

import { ArrowLeftRight, Bug, ShieldAlert, Sparkles } from 'lucide-react';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { type StageCodeLine, type TraceTelemetryField, VisualStage } from './visual-stage';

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
  readonly telemetry: readonly TraceTelemetryField[];
  readonly codeLines: readonly number[];
}

function buildOnionCode(order: OuterOrder, mode: OnionMode): readonly StageCodeLine[] {
  const first = order === 'logger-first' ? 'logger' : 'requireAuth';
  const second = order === 'logger-first' ? 'requireAuth' : 'logger';
  return [
    { n: 1, text: `app.use(${first});` },
    { n: 2, text: `app.use(${second});` },
    { n: 3, text: 'app.use(rateLimit);' },
    { n: 4, text: 'async function requireAuth(ctx, next) {' },
    {
      n: 5,
      text:
        mode === '401'
          ? "  if (!ctx.get('authorization')) return ctx.json({ code: 'UNAUTHORIZED' }, 401);"
          : mode === 'hang'
            ? '  // No next() and no response written'
            : "  ctx.state.user = verifyToken(ctx.get('authorization'));",
    },
    { n: 6, text: mode === 'hang' ? '  return; // silent exit: handler never runs' : '  await next();' },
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
        title: `${ring1} enters before await next()`,
        caption: `${ring1} runs its inbound phase and passes control to ring 2.`,
        statusPill: 'INWARD · RING 1',
        statusTone: 'bun',
        telemetry: [
          { label: 'Ring 1', value: ring1 },
          { label: 'Direction', value: 'Inward' },
          { label: 'Response', value: 'pending' },
          { label: 'Logged', value: order === 'logger-first' ? 'started' : 'not yet' },
        ],
        codeLines: [1, 6],
      },
      {
        ring: 1,
        orbX: 96,
        orbY: 135,
        title: `${ring2} enters before await next()`,
        caption: `${ring2} validates input state and calls await next().`,
        statusPill: 'INWARD · RING 2',
        statusTone: 'bun',
        telemetry: [
          { label: 'Ring 2', value: ring2 },
          { label: 'Direction', value: 'Inward' },
          { label: 'Response', value: 'pending' },
          { label: 'Logged', value: 'started' },
        ],
        codeLines: [2, 5, 6],
      },
      {
        ring: 2,
        orbX: 136,
        orbY: 135,
        title: 'RateLimit checks token bucket',
        caption: 'Quota allows request (98/100 left) and invokes handler.',
        statusPill: 'INWARD · RING 3',
        statusTone: 'bun',
        telemetry: [
          { label: 'Ring 3', value: 'RateLimit' },
          { label: 'Remaining', value: '98 / 100', tone: 'ok' },
          { label: 'Response', value: 'pending' },
          { label: 'Logged', value: 'started' },
        ],
        codeLines: [3],
      },
      {
        ring: 3,
        orbX: 180,
        orbY: 135,
        title: 'Handler returns 200 OK JSON',
        caption: 'Core handler resolves Response; rings now unwind outward.',
        statusPill: 'CORE · 200',
        statusTone: 'ok',
        telemetry: [
          { label: 'Stage', value: 'Handler', tone: 'ok' },
          { label: 'Status', value: '200 OK', tone: 'ok' },
          { label: 'Direction', value: 'Turnaround' },
          { label: 'Logged', value: 'pending unwind' },
        ],
        codeLines: [6],
      },
      {
        ring: 2,
        orbX: 224,
        orbY: 135,
        title: 'RateLimit stamps quota header',
        caption: 'Adds X-RateLimit-Remaining: 98 on the way outward.',
        statusPill: 'OUTWARD · RING 3',
        statusTone: 'ok',
        telemetry: [
          { label: 'Ring 3', value: 'RateLimit' },
          { label: 'Header', value: 'X-RateLimit: 98' },
          { label: 'Direction', value: 'Outward' },
          { label: 'Status', value: '200 OK', tone: 'ok' },
        ],
        codeLines: [3],
      },
      {
        ring: 1,
        orbX: 264,
        orbY: 135,
        title: `${ring2} unwinds after await next()`,
        caption: `${ring2} completes post-handler logic and returns control outward.`,
        statusPill: 'OUTWARD · RING 2',
        statusTone: 'ok',
        telemetry: [
          { label: 'Ring 2', value: ring2 },
          { label: 'Direction', value: 'Outward' },
          { label: 'Status', value: '200 OK', tone: 'ok' },
          { label: 'Logged', value: order === 'auth-first' ? 'recorded' : 'next' },
        ],
        codeLines: [2, 6],
      },
      {
        ring: 0,
        orbX: 304,
        orbY: 135,
        title: `${ring1} flushes final 200 OK`,
        caption: 'Outer ring finishes and writes the 200 response to the socket.',
        statusPill: '200 COMPLETE',
        statusTone: 'ok',
        telemetry: [
          { label: 'Ring 1', value: ring1 },
          { label: 'Status', value: '200 OK', tone: 'ok' },
          { label: 'Duration', value: '2.1ms', tone: 'bun' },
          { label: 'Logged', value: 'recorded', tone: 'ok' },
        ],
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
          title: 'Logger starts timer at Ring 1',
          caption: 'Outermost Logger records every request before Auth runs.',
          statusPill: 'INWARD · RING 1',
          statusTone: 'bun',
          telemetry: [
            { label: 'Ring 1', value: 'Logger' },
            { label: 'Ring 2', value: 'Auth' },
            { label: 'Status', value: 'pending' },
            { label: 'Logged', value: 'started' },
          ],
          codeLines: [1],
        },
        {
          ring: 1,
          orbX: 96,
          orbY: 135,
          title: 'Auth returns 401 without calling next()',
          caption: 'Missing token short-circuits RateLimit and Handler completely.',
          statusPill: '401 SHORT-CIRCUIT',
          statusTone: 'err',
          telemetry: [
            { label: 'Stopped at', value: 'Auth (Ring 2)', tone: 'err' },
            { label: 'Bypassed', value: 'RateLimit, Handler' },
            { label: 'Status', value: '401', tone: 'err' },
            { label: 'Logged', value: 'unwinding to Ring 1' },
          ],
          codeLines: [4, 5],
        },
        {
          ring: 0,
          orbX: 304,
          orbY: 135,
          title: 'Logger unwinds and records 401',
          caption: 'Because Logger wrapped Auth, the 401 response is logged cleanly.',
          statusPill: '401 LOGGED',
          statusTone: 'err',
          telemetry: [
            { label: 'Order', value: 'Logger -> Auth', tone: 'ok' },
            { label: 'Status', value: '401', tone: 'err' },
            { label: 'Bypassed', value: 'RateLimit, Handler' },
            { label: 'Logged', value: 'yes (401)', tone: 'ok' },
          ],
          codeLines: [1],
        },
      ];
    }

    return [
      {
        ring: 0,
        orbX: 56,
        orbY: 135,
        title: 'Auth returns 401 at Ring 1',
        caption: 'Auth rejects before Logger enters. Ring 2 never runs.',
        statusPill: '401 AT RING 1',
        statusTone: 'err',
        telemetry: [
          { label: 'Stopped at', value: 'Auth (Ring 1)', tone: 'err' },
          { label: 'Bypassed', value: 'Logger, RateLimit, Handler' },
          { label: 'Status', value: '401', tone: 'err' },
          { label: 'Logged', value: 'no', tone: 'warn' },
        ],
        codeLines: [1, 4, 5],
      },
      {
        ring: 0,
        orbX: 304,
        orbY: 135,
        title: '401 returned without running Logger',
        caption: 'Logger sat inside Auth, so this 401 never appeared in logs.',
        statusPill: '401 UNLOGGED',
        statusTone: 'warn',
        telemetry: [
          { label: 'Order', value: 'Auth -> Logger', tone: 'warn' },
          { label: 'Status', value: '401', tone: 'err' },
          { label: 'Logger ran', value: 'no (skipped)', tone: 'warn' },
          { label: 'Fix', value: 'Mount Logger first' },
        ],
        codeLines: [1, 2],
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
            title: 'Logger awaits next()',
            caption: 'Logger enters Ring 1 and waits for Auth to resolve.',
            statusPill: 'INWARD · RING 1',
            statusTone: 'bun' as const,
            telemetry: [
              { label: 'Ring 1', value: 'Logger' },
              { label: 'Waiting on', value: 'Auth' },
              { label: 'Status', value: 'pending' },
              { label: 'Handler', value: 'not reached' },
            ],
            codeLines: [1],
          },
        ]
      : []),
    {
      ring: authRing,
      orbX: authX,
      orbY: 135,
      title: 'Auth returned without calling next() or writing a body',
      caption: 'Skipping next() stops downstream rings early. On Web runtimes, status 404 becomes a JSON 404 envelope; any other status sends an empty response (default 200).',
      statusPill: 'SILENT EXIT',
      statusTone: 'warn',
      telemetry: [
        { label: 'Stopped at', value: 'Auth', tone: 'warn' },
        { label: 'Handler', value: 'never runs', tone: 'err' },
        { label: 'Default wire', value: 'empty 200 (or 404)', tone: 'warn' },
        { label: 'Fix', value: 'await next() or reply' },
      ],
      codeLines: [4, 5, 6],
    },
  ];
}

export function MiddlewareOnionVisualizer() {
  const [order, setOrder] = useState<OuterOrder>('logger-first');
  const [mode, setMode] = useState<OnionMode>('ok');
  const steps = useMemo(() => buildOnionSteps(order, mode), [order, mode]);
  const codeLines = useMemo(() => buildOnionCode(order, mode), [order, mode]);
  const [stepIdx, setStepIdx] = useState(() => steps.length - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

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
    if (safeIdx >= steps.length - 1) {
      const stopId = window.setTimeout(() => setPlaying(false), 0);
      return () => window.clearTimeout(stopId);
    }
    const ms = Math.round(900 / speed);
    const id = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(steps.length - 1, prev + 1));
    }, ms);
    return () => window.clearTimeout(id);
  }, [playing, speed, order, mode, safeIdx, steps.length]);

  const applyConfig = useCallback((nextOrder: OuterOrder, nextMode: OnionMode) => {
    const nextSteps = buildOnionSteps(nextOrder, nextMode);
    setPlaying(false);
    setOrder(nextOrder);
    setMode(nextMode);
    setStepIdx(nextSteps.length - 1);
  }, []);

  const jumpToRing = (ringIdx: number) => {
    const match = steps.findIndex((s) => s.ring === ringIdx);
    if (match >= 0) {
      setPlaying(false);
      setStepIdx(match);
    }
  };

  const handleRingKey = (event: KeyboardEvent<SVGGElement>, ringIdx: number, bypassed: boolean) => {
    if (bypassed) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      jumpToRing(ringIdx);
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

  return (
    <VisualStage
      layout="stacked"
      ruleSummary="Middleware executes inward before await next() and unwinds outward in reverse order. Registration order decides which layers observe 401 short-circuits."
      trackLabel="ƒ Functional · Middleware"
      trackTone="fn"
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
      codeFile="src/middleware/pipeline.ts"
      codeLines={codeLines}
      activeCodeLines={current.codeLines}
      invariantText="Only rings entered on the way in unwind on the way out. Omitting next() with no body exits early (empty 200, or 404 JSON on Web); omitting await before next() lets outbound code race async handlers."
      invariantActionLabel="Test Auth -> Logger 401"
      onInvariantAction={() => applyConfig('auth-first', '401')}
      controls={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
            <legend className="sr-only">Middleware execution scenario</legend>
            <button
              type="button"
              aria-pressed={mode === 'ok'}
              onClick={() => applyConfig(order, 'ok')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === 'ok' ? 'var(--ds-ok)' : 'var(--ds-line)',
                backgroundColor: mode === 'ok' ? 'var(--ds-ok-wash)' : 'var(--ds-page)',
                color: mode === 'ok' ? 'var(--ds-ok-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              200 path
            </button>
            <button
              type="button"
              aria-pressed={mode === '401'}
              onClick={() => applyConfig(order, '401')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === '401' ? 'var(--ds-err)' : 'var(--ds-line)',
                backgroundColor: mode === '401' ? 'var(--ds-err-wash)' : 'var(--ds-page)',
                color: mode === '401' ? 'var(--ds-err-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              401 short-circuit
            </button>
            <button
              type="button"
              aria-pressed={mode === 'hang'}
              onClick={() => applyConfig(order, 'hang')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === 'hang' ? 'var(--ds-warn)' : 'var(--ds-line)',
                backgroundColor: mode === 'hang' ? 'var(--ds-warn-wash)' : 'var(--ds-page)',
                color: mode === 'hang' ? 'var(--ds-warn-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <Bug className="size-3.5" aria-hidden="true" />
              No next() (silent exit)
            </button>
          </fieldset>

          <button
            type="button"
            onClick={() =>
              applyConfig(order === 'logger-first' ? 'auth-first' : 'logger-first', mode)
            }
            className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] px-3 font-mono text-xs font-semibold text-[var(--ds-cls-text)] hover:brightness-105"
          >
            <ArrowLeftRight className="size-3.5" aria-hidden="true" />
            Order: {order === 'logger-first' ? 'Logger -> Auth' : 'Auth -> Logger'}
          </button>
        </div>
      }
      canvas={
        <div className="flex flex-col items-center gap-2 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
          <div className="flex w-full items-center justify-between font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
            <span>Request in (before next)</span>
            <span>Response out (after next)</span>
          </div>
          <svg
            viewBox="0 0 360 264"
            className="block h-auto w-full max-w-[440px]"
            role="img"
            aria-label={`Middleware onion diagram at ${current.title}`}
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
                  role={bypassed ? undefined : 'button'}
                  tabIndex={bypassed ? undefined : 0}
                  aria-label={bypassed ? undefined : `Inspect ${ring.label}`}
                  onClick={() => !bypassed && jumpToRing(idx)}
                  onKeyDown={(e) => handleRingKey(e, idx, bypassed)}
                  className={bypassed ? '' : 'ds-focus cursor-pointer'}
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
                    y={135 - ring.ry + 17}
                    textAnchor="middle"
                    fontSize="12"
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
                    ? 'M 96 135 C 96 226, 304 226, 304 135'
                    : 'M 56 135 C 56 244, 304 244, 304 135'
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
                transition: 'transform 340ms cubic-bezier(0.32, 1.28, 0.54, 1)',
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

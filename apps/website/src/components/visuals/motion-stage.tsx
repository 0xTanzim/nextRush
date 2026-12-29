'use client';

import {
  Check,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';

type RuntimeId = 'bun' | 'node' | 'edge' | 'lambda' | 'deno';

interface RuntimeMeta {
  readonly id: RuntimeId;
  readonly label: string;
  readonly rank: string;
  readonly adapter: string;
  readonly entry: string;
  readonly baseLatencyMs: number;
}

const RUNTIMES: readonly RuntimeMeta[] = [
  {
    id: 'bun',
    label: 'Bun',
    rank: '#1 Primary',
    adapter: 'Native Bun.serve',
    entry: 'export default { port: 8080, fetch: toFetchHandler(app) }',
    baseLatencyMs: 0.4,
  },
  {
    id: 'node',
    label: 'Node.js',
    rank: '#2',
    adapter: '@nextrush/adapter-node',
    entry: 'await serve(app, { port: 8080 })',
    baseLatencyMs: 0.9,
  },
  {
    id: 'edge',
    label: 'Edge',
    rank: '#3',
    adapter: '@nextrush/adapter-edge',
    entry: 'export default { fetch: toFetchHandler(app) }',
    baseLatencyMs: 0.5,
  },
  {
    id: 'lambda',
    label: 'Lambda',
    rank: '#4',
    adapter: '@nextrush/adapter-serverless',
    entry: 'export const handler = createLambdaHandler(app)',
    baseLatencyMs: 1.4,
  },
  {
    id: 'deno',
    label: 'Deno',
    rank: '#5 Last',
    adapter: 'Deno.serve',
    entry: 'Deno.serve({ port: 8080 }, toFetchHandler(app))',
    baseLatencyMs: 0.8,
  },
] as const;

interface StageDef {
  readonly id: string;
  readonly short: string;
  readonly name: string;
  readonly role: string;
  readonly accentVar: string;
  readonly textVar: string;
  readonly washVar: string;
  readonly durationMs: number;
  readonly headers: ReadonlyArray<readonly [string, string, boolean?]>;
  readonly summary: string;
  readonly shortCircuit?: boolean;
}

function buildStages(runtime: RuntimeMeta, blockAuth: boolean): readonly StageDef[] {
  return [
    {
      id: 'runtime',
      short: runtime.label,
      name: `${runtime.label} Runtime`,
      role: 'Native HTTP ingress',
      accentVar: runtime.id === 'bun' ? 'var(--ds-bun)' : 'var(--ds-info)',
      textVar: runtime.id === 'bun' ? 'var(--ds-bun-text)' : 'var(--ds-info-text)',
      washVar: runtime.id === 'bun' ? 'var(--ds-bun-wash)' : 'var(--ds-info-wash)',
      durationMs: runtime.baseLatencyMs,
      headers: [
        ['method', 'POST'],
        ['path', '/api/chat'],
      ],
      summary: `${runtime.label} hands the incoming Request to NextRush via ${runtime.adapter}.`,
    },
    {
      id: 'middleware-in',
      short: 'MW in',
      name: 'Middleware Onion (in)',
      role: 'requestId · auth · rateLimit',
      accentVar: blockAuth ? 'var(--ds-err)' : 'var(--ds-cls)',
      textVar: blockAuth ? 'var(--ds-err-text)' : 'var(--ds-cls-text)',
      washVar: blockAuth ? 'var(--ds-err-wash)' : 'var(--ds-cls-wash)',
      durationMs: blockAuth ? 0.3 : 0.6,
      headers: blockAuth
        ? [
            ['x-request-id', 'req_91f2'],
            ['auth', 'MISSING', true],
          ]
        : [
            ['x-request-id', 'req_91f2'],
            ['user', 'ada'],
          ],
      summary: blockAuth
        ? 'Auth returns 401 immediately. Request bypasses Trie and Handler straight to response.'
        : 'Outer layers attach request ID, verify token, and call await next().',
    },
    {
      id: 'trie',
      short: 'Trie',
      name: 'Segment Trie Router',
      role: 'O(depth) lookup',
      accentVar: 'var(--ds-fn)',
      textVar: 'var(--ds-fn-text)',
      washVar: 'var(--ds-fn-wash)',
      durationMs: 0.1,
      headers: blockAuth
        ? [['router', 'BYPASSED', true]]
        : [
            ['match', 'POST /api/chat'],
            ['hops', '2 segments'],
          ],
      summary: blockAuth
        ? 'Never reached because Auth already resolved the Response.'
        : 'Matches segments in URL-depth steps regardless of total route count.',
      shortCircuit: blockAuth,
    },
    {
      id: 'handler',
      short: 'Handler',
      name: 'Handler & Validation',
      role: 'Standard Schema · SSE',
      accentVar: 'var(--ds-ok)',
      textVar: 'var(--ds-ok-text)',
      washVar: 'var(--ds-ok-wash)',
      durationMs: 1.2,
      headers: blockAuth
        ? [['handler', 'BYPASSED', true]]
        : [
            ['content-type', 'text/event-stream'],
            ['db-calls', '1 query'],
          ],
      summary: blockAuth
        ? 'Protected handler never executes, avoiding database and model calls.'
        : 'Validates JSON payload and streams chunks with AbortSignal cleanup.',
      shortCircuit: blockAuth,
    },
    {
      id: 'middleware-out',
      short: 'MW out',
      name: 'Middleware Onion (out)',
      role: 'Timing · error envelope',
      accentVar: blockAuth ? 'var(--ds-err)' : 'var(--ds-cls)',
      textVar: blockAuth ? 'var(--ds-err-text)' : 'var(--ds-cls-text)',
      washVar: blockAuth ? 'var(--ds-err-wash)' : 'var(--ds-cls-wash)',
      durationMs: 0.2,
      headers: blockAuth
        ? [
            ['status', '401', true],
            ['schema', 'nextrush.error.v1'],
          ]
        : [
            ['status', '200 OK'],
            ['x-response-time', '2.5ms'],
          ],
      summary: blockAuth
        ? 'Returns structured nextrush.error.v1 JSON with code, fix, and traceId.'
        : 'Response unwinds back through outer middleware before flushing to the wire.',
    },
  ];
}

const SPEEDS = [0.5, 1, 2] as const;
const STEP_MS = 1350;
const RAIL_STOPS_PCT = [10, 30, 50, 70, 90] as const;
const RAIL_BYPASS_THRESHOLD = 0.84;

function evalCubic(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function getRailCoords(progress: number, blockAuth: boolean): { xPx: number; yPct: number } {
  const p = Math.max(0, Math.min(1, progress));
  const spineX = 20;
  if (!blockAuth) {
    return { xPx: spineX, yPct: RAIL_STOPS_PCT[0] + p * (RAIL_STOPS_PCT[4] - RAIL_STOPS_PCT[0]) };
  }
  if (p <= 0.28) {
    const t = p / 0.28;
    return { xPx: spineX, yPct: RAIL_STOPS_PCT[0] + t * (RAIL_STOPS_PCT[1] - RAIL_STOPS_PCT[0]) };
  }
  if (p <= RAIL_BYPASS_THRESHOLD) {
    const t = (p - 0.28) / (RAIL_BYPASS_THRESHOLD - 0.28);
    return {
      xPx: evalCubic(t, spineX, 3, 3, spineX),
      yPct: evalCubic(t, RAIL_STOPS_PCT[1], RAIL_STOPS_PCT[1], RAIL_STOPS_PCT[4], RAIL_STOPS_PCT[4]),
    };
  }
  return { xPx: spineX, yPct: RAIL_STOPS_PCT[4] };
}

export function MotionStage() {
  const [runtimeId, setRuntimeId] = useState<RuntimeId>('bun');
  const [blockAuth, setBlockAuth] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0.26);
  const progressRef = useRef(0.26);
  const [reducedMotion, setReducedMotion] = useState(false);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLElement>(null);

  const setProgressSynced = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    progressRef.current = clamped;
    setProgress(clamped);
  }, []);

  const runtime = RUNTIMES.find((r) => r.id === runtimeId) ?? RUNTIMES[0];
  const stages = useMemo(() => buildStages(runtime, blockAuth), [runtime, blockAuth]);
  const totalAnimMs = stages.length * STEP_MS;

  const activeIndex = useMemo(() => {
    if (blockAuth) {
      if (progress < 0.24) return 0;
      if (progress < RAIL_BYPASS_THRESHOLD) return 1;
      return 4;
    }
    return Math.min(stages.length - 1, Math.max(0, Math.floor(progress * stages.length)));
  }, [blockAuth, progress, stages.length]);

  const activeStage = stages[activeIndex];
  const totalLatencyMs = stages.reduce((acc, s) => acc + (s.shortCircuit ? 0 : s.durationMs), 0);
  const cumulativeMs = stages
    .slice(0, activeIndex + 1)
    .reduce((acc, s) => acc + (s.shortCircuit ? 0 : s.durationMs), 0);

  const packet = getRailCoords(progress, blockAuth);
  const packetColor =
    blockAuth && progress > 0.26 ? 'var(--ds-err)' : activeStage.accentVar;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastTsRef.current = null;
      return;
    }

    const tick = (ts: number) => {
      if (lastTsRef.current === null) lastTsRef.current = ts;
      const dt = ts - lastTsRef.current;
      lastTsRef.current = ts;

      const next = progressRef.current + (dt * speed) / totalAnimMs;
      if (next >= 1) {
        progressRef.current = 1;
        setProgress(1);
        setPlaying(false);
        return;
      }
      progressRef.current = next;
      setProgress(next);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed, totalAnimMs]);

  const jumpToStage = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(stages.length - 1, index));
      setPlaying(false);
      if (blockAuth) {
        if (clamped === 0) {
          setProgressSynced(0.05);
          return;
        }
        if (clamped === 1) {
          setProgressSynced(0.35);
          return;
        }
        if (clamped >= 4) {
          setProgressSynced(0.9);
          return;
        }
        setProgressSynced(activeIndex >= 4 ? 0.35 : 0.9);
        return;
      }
      setProgressSynced((clamped + 0.1) / stages.length);
    },
    [activeIndex, blockAuth, setProgressSynced, stages.length],
  );

  const togglePlay = useCallback(() => {
    if (reducedMotion) {
      jumpToStage((activeIndex + 1) % stages.length);
      return;
    }
    if (progress >= 0.995) setProgressSynced(0);
    setPlaying((p) => !p);
  }, [activeIndex, jumpToStage, progress, reducedMotion, setProgressSynced, stages.length]);

  const replay = useCallback(() => {
    setProgressSynced(blockAuth && reducedMotion ? 0.35 : 0);
    if (reducedMotion) {
      setPlaying(false);
      return;
    }
    setPlaying(true);
  }, [blockAuth, reducedMotion, setProgressSynced]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const handleKey = (event: KeyboardEvent) => {
      const isInput =
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement;
      if (isInput) return;
      if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        togglePlay();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        jumpToStage(activeIndex + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        jumpToStage(activeIndex - 1);
      } else if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        replay();
      }
    };
    el.addEventListener('keydown', handleKey);
    return () => el.removeEventListener('keydown', handleKey);
  }, [activeIndex, jumpToStage, replay, togglePlay]);

  const waterfallRows = useMemo(
    () =>
      stages.reduce<Array<{ stage: StageDef; startPct: number; widthPct: number }>>(
        (rows, stage, idx) => {
          const priorMs = stages
            .slice(0, idx)
            .reduce((acc, s) => acc + (s.shortCircuit ? 0 : s.durationMs), 0);
          const startPct = totalLatencyMs > 0 ? (priorMs / totalLatencyMs) * 100 : 0;
          const widthPct =
            stage.shortCircuit || totalLatencyMs === 0
              ? 0
              : (stage.durationMs / totalLatencyMs) * 100;
          rows.push({ stage, startPct, widthPct });
          return rows;
        },
        [],
      ),
    [stages, totalLatencyMs],
  );

  return (
    <section
      ref={stageRef}
      aria-label="Interactive 3D Request Flight visualizer. Focus a control and press Left or Right arrows to step, or R to replay."
      className="ds-bezel not-prose my-6"
    >
      <div className="ds-bezel-inner overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex size-2 rounded-full bg-[var(--ds-bun)] ${playing && !reducedMotion ? 'ds-led-live' : ''}`}
              aria-hidden="true"
            />
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--ds-fg)]">
              Request pipeline stage
            </span>
            <span className="rounded-md border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[11px] text-[var(--ds-fg-muted)]">
              Illustrative timeline
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <fieldset className="m-0 flex flex-wrap items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <legend className="sr-only">Runtime priority order: Bun first</legend>
              {RUNTIMES.map((item) => {
                const selected = item.id === runtimeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setRuntimeId(item.id)}
                    className="ds-focus min-h-8 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors"
                    style={{
                      backgroundColor: selected
                        ? item.id === 'bun'
                          ? 'var(--ds-bun-wash)'
                          : 'var(--ds-elevated)'
                        : 'transparent',
                      color: selected
                        ? item.id === 'bun'
                          ? 'var(--ds-bun-text)'
                          : 'var(--ds-fg)'
                        : 'var(--ds-fg-muted)',
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </fieldset>

            <button
              type="button"
              aria-pressed={blockAuth}
              onClick={() => {
                const next = !blockAuth;
                setBlockAuth(next);
                setProgressSynced(next && reducedMotion ? 0.35 : 0);
                setPlaying(!reducedMotion);
              }}
              className="ds-focus inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors"
              style={{
                borderColor: blockAuth ? 'var(--ds-err)' : 'var(--ds-line)',
                backgroundColor: blockAuth ? 'var(--ds-err-wash)' : 'var(--ds-card)',
                color: blockAuth ? 'var(--ds-err-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              {blockAuth ? '401 Short-Circuit ON' : 'Simulate 401'}
            </button>
          </div>
        </div>

        <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.22fr)_minmax(0,0.88fr)] lg:items-center lg:gap-8">
          <div className="ds-flight-scene relative min-w-0 py-2 md:py-4">
            <div className="grid grid-cols-[2rem_minmax(0,1fr)] items-stretch gap-2">
              <div className="relative h-full w-8 select-none" aria-hidden="true">
                <span
                  className="absolute left-1/2 -translate-x-1/2 rounded-full border-l border-dashed"
                  style={{
                    top: `${RAIL_STOPS_PCT[0]}%`,
                    bottom: `${100 - RAIL_STOPS_PCT[4]}%`,
                    borderColor: 'var(--ds-line-strong)',
                    opacity: blockAuth ? 0.25 : 0.65,
                  }}
                />
                {!blockAuth ? (
                  <span
                    className="absolute left-1/2 w-0.5 -translate-x-1/2 rounded-full"
                    style={{
                      top: `${RAIL_STOPS_PCT[0]}%`,
                      height: `${Math.max(0, packet.yPct - RAIL_STOPS_PCT[0])}%`,
                      background:
                        'linear-gradient(180deg, var(--ds-bun), var(--ds-cls), var(--ds-fn), var(--ds-ok))',
                    }}
                  />
                ) : (
                  <>
                    <span
                      className="absolute left-1/2 w-0.5 -translate-x-1/2 rounded-full"
                      style={{
                        top: `${RAIL_STOPS_PCT[0]}%`,
                        height: `${RAIL_STOPS_PCT[1] - RAIL_STOPS_PCT[0]}%`,
                        backgroundColor: 'var(--ds-bun)',
                      }}
                    />
                    <span
                      className="absolute left-0.5 w-3.5 rounded-l-full border-y-2 border-l-2 border-dashed"
                      style={{
                        top: `${RAIL_STOPS_PCT[1]}%`,
                        height: `${RAIL_STOPS_PCT[4] - RAIL_STOPS_PCT[1]}%`,
                        borderColor: 'var(--ds-err)',
                      }}
                    />
                  </>
                )}

                {RAIL_STOPS_PCT.map((pct, idx) => {
                  const st = stages[idx];
                  const active = idx === activeIndex;
                  const skipped = Boolean(st?.shortCircuit);
                  return (
                    <span
                      key={st.id}
                      className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
                      style={{
                        top: `${pct}%`,
                        width: active ? '10px' : '7px',
                        height: active ? '10px' : '7px',
                        backgroundColor: skipped
                          ? 'var(--ds-page)'
                          : active
                            ? st.accentVar
                            : 'var(--ds-line-strong)',
                        border: skipped ? '1.5px dashed var(--ds-err)' : '1.5px solid var(--ds-card)',
                      }}
                    />
                  );
                })}

                <span
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    left: `${packet.xPx}px`,
                    top: `${packet.yPct}%`,
                    width: '18px',
                    height: '18px',
                    backgroundColor: packetColor,
                    opacity: 0.24,
                  }}
                />
                <span
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-[var(--ds-card)]"
                  style={{
                    left: `${packet.xPx}px`,
                    top: `${packet.yPct}%`,
                    width: '10px',
                    height: '10px',
                    borderColor: packetColor,
                  }}
                />
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                {stages.map((stage, index) => {
                  const isActive = index === activeIndex;
                  const isPast = !stage.shortCircuit && index < activeIndex;
                  const skipped = Boolean(stage.shortCircuit);
                  const sharePct =
                    skipped || totalLatencyMs === 0
                      ? 0
                      : Math.round((stage.durationMs / totalLatencyMs) * 100);
                  return (
                    <button
                      key={stage.id}
                      type="button"
                      onClick={() => jumpToStage(index)}
                      className={`ds-flight-plane ds-focus relative flex w-full cursor-pointer items-center justify-between gap-3 overflow-hidden rounded-xl border px-3.5 py-3 text-left sm:px-4 ${skipped ? 'ds-flight-bypassed' : ''}`}
                      style={{
                        transform:
                          isActive && !reducedMotion
                            ? 'translateX(4px)'
                            : skipped && !reducedMotion
                              ? 'scale(0.99)'
                              : 'none',
                        opacity: skipped ? 0.56 : isActive || isPast ? 1 : 0.78,
                        borderColor: isActive
                          ? stage.accentVar
                          : skipped
                            ? 'color-mix(in oklch, var(--ds-err) 35%, var(--ds-line))'
                            : 'var(--ds-line)',
                        backgroundColor: isActive ? 'var(--ds-elevated)' : 'var(--ds-page)',
                        boxShadow: isActive ? 'var(--ds-shadow-plane-active)' : 'var(--ds-shadow-l2)',
                      }}
                    >
                      {isActive ? (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 top-0 h-px"
                          style={{
                            background: `linear-gradient(90deg, ${stage.accentVar}, transparent 68%)`,
                          }}
                        />
                      ) : null}

                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="flex size-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold tabular-nums"
                          style={{
                            backgroundColor: skipped ? 'var(--ds-err-wash)' : stage.washVar,
                            color: skipped ? 'var(--ds-err-text)' : stage.textVar,
                          }}
                        >
                          {isPast ? (
                            <Check className="size-3.5" aria-hidden="true" />
                          ) : (
                            index + 1
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-semibold text-[var(--ds-fg)]">
                              {stage.name}
                            </span>
                            {skipped ? (
                              <span className="rounded bg-[var(--ds-err-wash)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[var(--ds-err-text)]">
                                Bypassed
                              </span>
                            ) : blockAuth && index === 1 ? (
                              <span className="rounded bg-[var(--ds-err-wash)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[var(--ds-err-text)]">
                                401 Reject
                              </span>
                            ) : null}
                          </div>
                          <p className="truncate font-mono text-xs text-[var(--ds-fg-muted)]">
                            {stage.role}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="font-mono text-xs font-medium tabular-nums text-[var(--ds-fg-secondary)]">
                          {skipped ? '0.0ms' : `${stage.durationMs.toFixed(1)}ms`}
                        </span>
                        <span
                          aria-hidden="true"
                          className="block h-1 w-14 overflow-hidden rounded-full bg-[var(--ds-line-subtle)]"
                        >
                          <span
                            className="block h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${skipped ? 0 : sharePct}%`,
                              minWidth: skipped ? 0 : '3px',
                              backgroundColor: stage.accentVar,
                            }}
                          />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div
            className="flex min-w-0 flex-col gap-4 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)] p-4 sm:p-5"
            style={{ boxShadow: 'var(--ds-inner-well)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-xs font-semibold text-[var(--ds-fg)]">
                <Zap className="size-3.5" style={{ color: activeStage.textVar }} aria-hidden="true" />
                Stage {activeIndex + 1} / {stages.length}
              </span>
              <span
                className="whitespace-nowrap rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums"
                style={{
                  backgroundColor: blockAuth ? 'var(--ds-err-wash)' : 'var(--ds-ok-wash)',
                  color: blockAuth ? 'var(--ds-err-text)' : 'var(--ds-ok-text)',
                }}
              >
                {blockAuth ? '401 Unauthorized' : '200 Streaming'} · {cumulativeMs.toFixed(1)}ms
              </span>
            </div>

            <div aria-live="polite" className="space-y-1.5">
              <h3 className="text-base font-semibold tracking-tight text-[var(--ds-fg)]">
                {activeStage.name}
              </h3>
              <p className="text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                {activeStage.summary}
              </p>
            </div>

            <div className="space-y-1.5 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                <span>Waterfall Latency</span>
                <span className="normal-case tracking-normal">True scale (ms)</span>
              </div>
              {waterfallRows.map(({ stage, startPct, widthPct }, idx) => (
                <div key={stage.id} className="flex items-center gap-2 font-mono text-[11px]">
                  <span
                    className="w-12 shrink-0 truncate"
                    style={{
                      color: idx === activeIndex ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                      fontWeight: idx === activeIndex ? 600 : 400,
                    }}
                  >
                    {stage.short}
                  </span>
                  <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[var(--ds-line-subtle)]">
                    {!stage.shortCircuit ? (
                      <div
                        className="absolute inset-y-0 rounded-full transition-all duration-300"
                        style={{
                          left: `${startPct}%`,
                          width: `${widthPct}%`,
                          minWidth: '3px',
                          backgroundColor: stage.accentVar,
                          opacity: idx <= activeIndex ? 1 : 0.3,
                        }}
                      />
                    ) : null}
                  </div>
                  <span className="w-10 shrink-0 text-right tabular-nums text-[var(--ds-fg-subtle)]">
                    {stage.shortCircuit ? '--' : `${stage.durationMs.toFixed(1)}`}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {activeStage.headers.map(([key, value, danger]) => (
                <span
                  key={key}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px]"
                  style={{
                    borderColor: danger ? 'var(--ds-err)' : 'var(--ds-line)',
                    backgroundColor: danger ? 'var(--ds-err-wash)' : 'var(--ds-page)',
                  }}
                >
                  <span className="text-[var(--ds-fg-muted)]">{key}:</span>
                  <span
                    className="font-semibold"
                    style={{ color: danger ? 'var(--ds-err-text)' : 'var(--ds-fg)' }}
                  >
                    {value}
                  </span>
                </span>
              ))}
            </div>

            <div className="min-w-0 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3 font-mono text-xs">
              <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                <span>{runtime.label} Entry</span>
                <span>{runtime.rank}</span>
              </div>
              <code className="ds-thin-scroll block overflow-x-auto whitespace-nowrap text-[11px]">
                <HighlightedLine text={runtime.entry} />
              </code>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => jumpToStage(activeIndex - 1)}
              aria-label="Previous step"
              className="ds-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause timeline' : 'Play timeline'}
              className="ds-focus ds-btn-primary inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold"
            >
              {playing ? (
                <Pause className="size-3.5" aria-hidden="true" />
              ) : (
                <Play className="size-3.5" aria-hidden="true" />
              )}
              {playing ? 'Pause' : progress >= 0.995 ? 'Play again' : 'Play'}
            </button>
            <button
              type="button"
              onClick={() => jumpToStage(activeIndex + 1)}
              aria-label="Next step"
              className="ds-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={replay}
              aria-label="Replay timeline from start"
              className="ds-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
            </button>
          </div>

          <label className="flex h-7 min-w-[140px] flex-1 items-center gap-2.5 text-xs text-[var(--ds-fg-muted)]">
            <span className="sr-only">Scrub timeline progress</span>
            <input
              type="range"
              min={0}
              max={1000}
              value={Math.round(progress * 1000)}
              onChange={(e) => {
                setPlaying(false);
                setProgressSynced(Number(e.target.value) / 1000);
              }}
              className="ds-range ds-focus w-full"
              style={{ ['--ds-pct' as string]: `${Math.round(progress * 100)}%` }}
            />
            <span className="w-9 shrink-0 text-right font-mono tabular-nums text-[var(--ds-fg-secondary)]">
              {Math.round(progress * 100)}%
            </span>
          </label>

          <fieldset className="m-0 flex items-center gap-1 border-0 p-0">
            <legend className="sr-only">Playback speed</legend>
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={speed === s}
                onClick={() => setSpeed(s)}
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
      </div>
    </section>
  );
}

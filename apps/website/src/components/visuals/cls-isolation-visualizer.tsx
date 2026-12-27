'use client';

import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { type StageCodeLine, type TraceTelemetryField, VisualStage } from './visual-stage';

type ClsMode = 'unsafe' | 'cls';

interface ClsStep {
  readonly phase: 'ana-start' | 'ana-await' | 'ben-enter' | 'ben-log' | 'ana-resume';
  readonly timeLabel: string;
  readonly cursorX: number;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly sharedValue: string;
  readonly overwritten: boolean;
  readonly anaRead?: string;
  readonly benRead?: string;
  readonly telemetry: readonly TraceTelemetryField[];
  readonly codeLines: readonly number[];
}

function buildClsCode(mode: ClsMode): readonly StageCodeLine[] {
  if (mode === 'unsafe') {
    return [
      { n: 1, text: "let currentUser = 'nobody';", clickable: true },
      { n: 2, text: 'async function handle(user: string, delay: number) {', clickable: true },
      { n: 3, text: '  currentUser = user;', clickable: true },
      { n: 4, text: '  await db.query(delay);', clickable: true },
      { n: 5, text: '  log(`${user} -> read ${currentUser}`);', clickable: true },
      { n: 6, text: '}', clickable: false },
      { n: 7, text: 'await Promise.all([', clickable: false },
      { n: 8, text: "  handle('Ana', 20),", clickable: true },
      { n: 9, text: "  handle('Ben', 5),", clickable: true },
      { n: 10, text: ']);', clickable: false },
    ];
  }

  return [
    { n: 1, text: 'const store = createClsStore<{ user: string }>();', clickable: true },
    { n: 2, text: 'app.use(clsMiddleware(store, (ctx) => ({', clickable: true },
    { n: 3, text: "  user: ctx.get('x-user') ?? 'guest',", clickable: true },
    { n: 4, text: '})));', clickable: false },
    { n: 5, text: 'async function handle(delay: number) {', clickable: false },
    { n: 6, text: '  await db.query(delay);', clickable: true },
    { n: 7, text: "  log(`read ${store.get('user')}`);", clickable: true },
    { n: 8, text: '}', clickable: false },
    { n: 9, text: "await Promise.all([req('Ana', 20), req('Ben', 5)]);", clickable: true },
  ];
}

function lineToStep(mode: ClsMode, line: number): number {
  if (mode === 'unsafe') {
    if (line === 1 || line === 2 || line === 8) return 0;
    if (line === 4) return 1;
    if (line === 3 || line === 9) return 2;
    if (line === 5) return 4;
    return 0;
  }
  if (line === 1 || line === 2 || line === 3) return 0;
  if (line === 6) return 1;
  if (line === 9) return 2;
  if (line === 7) return 4;
  return 0;
}

function buildClsSteps(mode: ClsMode): readonly ClsStep[] {
  if (mode === 'unsafe') {
    return [
      {
        phase: 'ana-start',
        timeLabel: 't = 0 ms',
        cursorX: 148,
        title: "Ana writes currentUser = 'Ana'",
        caption: 'Request A stores Ana in one module-level variable shared by the whole server.',
        statusPill: 'SHARED WRITE',
        statusTone: 'warn',
        sharedValue: 'Ana',
        overwritten: false,
        telemetry: [
          { label: 'Active request', value: 'Req A (Ana)', tone: 'bun' },
          { label: 'Current user read', value: 'Ana', tone: 'neutral' },
          { label: 'Shared DB', value: 'idle' },
          { label: 'Result', value: 'OK so far', tone: 'warn' },
        ],
        codeLines: [1, 3, 8],
      },
      {
        phase: 'ana-await',
        timeLabel: 't = 1 ms',
        cursorX: 205,
        title: 'Ana pauses at await db.query(20)',
        caption: 'The event loop frees up to handle other traffic while Ana waits on the database.',
        statusPill: 'ANA PAUSED',
        statusTone: 'bun',
        sharedValue: 'Ana',
        overwritten: false,
        telemetry: [
          { label: 'Active request', value: 'Req A (paused)', tone: 'bun' },
          { label: 'Current user read', value: 'Ana', tone: 'neutral' },
          { label: 'Shared DB', value: 'Ana: 20 ms' },
          { label: 'Result', value: 'WAITING', tone: 'warn' },
        ],
        codeLines: [4],
      },
      {
        phase: 'ben-enter',
        timeLabel: 't = 2 ms',
        cursorX: 256,
        title: "Ben overwrites currentUser = 'Ben'",
        caption:
          "Request B runs during Ana's pause and replaces the same module variable with Ben.",
        statusPill: 'OVERWRITTEN',
        statusTone: 'err',
        sharedValue: 'Ben',
        overwritten: true,
        telemetry: [
          { label: 'Active request', value: 'Req B (Ben)', tone: 'err' },
          { label: 'Current user read', value: 'Ben (clobbered!)', tone: 'err' },
          { label: 'Shared DB', value: 'Ana: 20 ms, Ben: 5 ms' },
          { label: 'Result', value: 'LEAKED', tone: 'err' },
        ],
        codeLines: [3, 9],
      },
      {
        phase: 'ben-log',
        timeLabel: 't = 7 ms',
        cursorX: 332,
        title: 'Ben finishes first and logs Ben',
        caption: 'Ben happens to read the value he wrote, so his request looks fine.',
        statusPill: 'BEN OK · A AT RISK',
        statusTone: 'err',
        sharedValue: 'Ben',
        overwritten: true,
        benRead: 'Ben',
        telemetry: [
          { label: 'Active request', value: 'Req B (done)', tone: 'neutral' },
          { label: 'Current user read', value: 'Ben', tone: 'ok' },
          { label: 'Shared DB', value: 'Ana still waiting' },
          { label: 'Result', value: 'LEAKED', tone: 'err' },
        ],
        codeLines: [4, 5],
      },
      {
        phase: 'ana-resume',
        timeLabel: 't = 20 ms',
        cursorX: 432,
        title: 'Ana resumes and reads Ben!',
        caption:
          "When Ana wakes up after await db.query(20), currentUser still holds Ben. Ana's request logs the wrong user.",
        statusPill: 'LEAKED · WRONG USER',
        statusTone: 'err',
        sharedValue: 'Ben',
        overwritten: true,
        benRead: 'Ben',
        anaRead: 'Ben',
        telemetry: [
          { label: 'Active request', value: 'Req A (Ana)', tone: 'err' },
          { label: 'Current user read', value: 'Ben (WRONG!)', tone: 'err' },
          { label: 'Shared DB', value: 'both settled' },
          { label: 'Result', value: 'LEAKED', tone: 'err' },
        ],
        codeLines: [5],
      },
    ];
  }

  return [
    {
      phase: 'ana-start',
      timeLabel: 't = 0 ms',
      cursorX: 148,
      title: 'clsMiddleware opens Pocket A for Ana',
      caption: 'Request A enters store.run({ user: "Ana" }, next). Its record is private to this chain.',
      statusPill: 'POCKET A OPEN',
      statusTone: 'bun',
      sharedValue: 'Ana',
      overwritten: false,
      telemetry: [
        { label: 'Active request', value: 'Req A (Ana)', tone: 'cls' },
        { label: 'Current user read', value: 'Ana (Pocket A)', tone: 'ok' },
        { label: 'Shared DB', value: 'idle' },
        { label: 'Result', value: 'ISOLATED', tone: 'ok' },
      ],
      codeLines: [1, 2, 3],
    },
    {
      phase: 'ana-await',
      timeLabel: 't = 1 ms',
      cursorX: 205,
      title: 'Ana pauses at await db.query(20)',
      caption: "AsyncLocalStorage keeps Pocket A bound to Ana's suspended continuation.",
      statusPill: 'POCKET A BOUND',
      statusTone: 'bun',
      sharedValue: 'Ana',
      overwritten: false,
      telemetry: [
        { label: 'Active request', value: 'Req A (paused)', tone: 'cls' },
        { label: 'Current user read', value: 'Ana (Pocket A)', tone: 'ok' },
        { label: 'Shared DB', value: 'Ana: 20 ms' },
        { label: 'Result', value: 'ISOLATED', tone: 'ok' },
      ],
      codeLines: [6],
    },
    {
      phase: 'ben-enter',
      timeLabel: 't = 2 ms',
      cursorX: 256,
      title: 'Ben opens a separate Pocket B',
      caption: 'Request B gets its own record. Pocket A is untouched inside AsyncLocalStorage.',
      statusPill: '2 POCKETS ACTIVE',
      statusTone: 'ok',
      sharedValue: 'Ben',
      overwritten: false,
      telemetry: [
        { label: 'Active request', value: 'Req B (Ben)', tone: 'cls' },
        { label: 'Current user read', value: 'Ben (Pocket B)', tone: 'ok' },
        { label: 'Shared DB', value: 'Ana: 20 ms, Ben: 5 ms' },
        { label: 'Result', value: 'ISOLATED', tone: 'ok' },
      ],
      codeLines: [2, 3, 9],
    },
    {
      phase: 'ben-log',
      timeLabel: 't = 7 ms',
      cursorX: 332,
      title: 'Ben finishes and reads Ben from Pocket B',
      caption: 'store.get("user") follows Ben\'s continuation and returns "Ben".',
      statusPill: 'BEN -> BEN',
      statusTone: 'ok',
      sharedValue: 'Ben',
      overwritten: false,
      benRead: 'Ben',
      telemetry: [
        { label: 'Active request', value: 'Req B (done)', tone: 'ok' },
        { label: 'Current user read', value: 'Ben (Pocket B)', tone: 'ok' },
        { label: 'Shared DB', value: 'Ana still waiting' },
        { label: 'Result', value: 'ISOLATED', tone: 'ok' },
      ],
      codeLines: [6, 7],
    },
    {
      phase: 'ana-resume',
      timeLabel: 't = 20 ms',
      cursorX: 432,
      title: 'Ana resumes and reads Ana from Pocket A',
      caption:
        'Each async continuation stays attached to its own pocket. Ana logs "Ana" and Ben logs "Ben".',
      statusPill: 'ISOLATED · 0 LEAKS',
      statusTone: 'ok',
      sharedValue: 'Ana',
      overwritten: false,
      benRead: 'Ben',
      anaRead: 'Ana',
      telemetry: [
        { label: 'Active request', value: 'Req A (Ana)', tone: 'ok' },
        { label: 'Current user read', value: 'Ana (Pocket A)', tone: 'ok' },
        { label: 'Shared DB', value: 'both settled' },
        { label: 'Result', value: 'ISOLATED', tone: 'ok' },
      ],
      codeLines: [7],
    },
  ];
}

export function ClsIsolationVisualizer() {
  const [mode, setMode] = useState<ClsMode>('unsafe');
  const steps = useMemo(() => buildClsSteps(mode), [mode]);
  const codeLines = useMemo(() => buildClsCode(mode), [mode]);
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
    const ms = Math.round(1050 / speed);
    const id = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(steps.length - 1, prev + 1));
    }, ms);
    return () => window.clearTimeout(id);
  }, [playing, speed, mode, safeIdx, steps.length]);

  const switchMode = useCallback((next: ClsMode) => {
    const nextSteps = buildClsSteps(next);
    setPlaying(false);
    setMode(next);
    setStepIdx(nextSteps.length - 1);
  }, []);

  const showBenPocket = safeIdx >= 2;
  const isLeakedFinal = mode === 'unsafe' && current.phase === 'ana-resume';
  const isIsolatedFinal = mode === 'cls' && current.phase === 'ana-resume';

  return (
    <VisualStage
      layout="stacked"
      ruleSummary="Compare a shared module variable against CLS when two HTTP requests pause and resume across overlapping await db.query() calls."
      trackLabel={mode === 'unsafe' ? 'Without CLS · Bug' : 'With CLS · Isolated'}
      trackTone={mode === 'unsafe' ? 'bun' : 'cls'}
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
      codeFile={mode === 'unsafe' ? 'broken-shared-variable.ts' : 'cls-isolated.ts'}
      codeLines={codeLines}
      activeCodeLines={current.codeLines}
      onCodeLineSelect={(line) => {
        setPlaying(false);
        setStepIdx(lineToStep(mode, line));
      }}
      invariantText={
        mode === 'unsafe'
          ? 'One module-level variable is shared by every concurrent request. Any await lets another user overwrite it.'
          : 'store.run() binds a separate AsyncLocalStorage pocket to each async chain, so concurrent requests never cross over.'
      }
      invariantActionLabel={mode === 'unsafe' ? 'Switch to With CLS' : 'Compare Without CLS'}
      onInvariantAction={() => switchMode(mode === 'unsafe' ? 'cls' : 'unsafe')}
      controls={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
            <legend className="sr-only">Choose CLS comparison scenario</legend>
            <button
              type="button"
              aria-pressed={mode === 'unsafe'}
              onClick={() => switchMode('unsafe')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === 'unsafe' ? 'var(--ds-err)' : 'var(--ds-line)',
                backgroundColor: mode === 'unsafe' ? 'var(--ds-err-wash)' : 'var(--ds-page)',
                color: mode === 'unsafe' ? 'var(--ds-err-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              Without CLS (bug)
            </button>
            <button
              type="button"
              aria-pressed={mode === 'cls'}
              onClick={() => switchMode('cls')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: mode === 'cls' ? 'var(--ds-ok)' : 'var(--ds-line)',
                backgroundColor: mode === 'cls' ? 'var(--ds-ok-wash)' : 'var(--ds-page)',
                color: mode === 'cls' ? 'var(--ds-ok-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              With CLS (safe)
            </button>
          </fieldset>

          <span
            className="rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold"
            style={{
              borderColor: mode === 'unsafe' ? 'var(--ds-err)' : 'var(--ds-cls-border)',
              backgroundColor: mode === 'unsafe' ? 'var(--ds-err-wash)' : 'var(--ds-cls-wash)',
              color: mode === 'unsafe' ? 'var(--ds-err-text)' : 'var(--ds-cls-text)',
            }}
          >
            {mode === 'unsafe' ? '1 shared variable' : 'AsyncLocalStorage'}
          </span>
        </div>
      }
      canvas={
        <div className="ds-thin-scroll w-full overflow-x-auto rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-2.5">
          <svg
            viewBox="0 0 652 260"
            className="block h-auto w-full min-w-[540px]"
            role="img"
            aria-label={`CLS isolation timeline in ${mode === 'unsafe' ? 'shared variable bug' : 'isolated CLS pocket'} mode at ${current.title}`}
          >
            <text
              x="16"
              y="22"
              fontSize="11.5"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-muted)"
            >
              TIMELINE (CONCURRENT REQUESTS)
            </text>
            <text
              x="546"
              y="22"
              textAnchor="middle"
              fontSize="11.5"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-muted)"
            >
              {mode === 'unsafe' ? 'SHARED MEMORY' : 'ASYNC POCKETS'}
            </text>

            {[
              { x: 148, label: '0ms' },
              { x: 256, label: '2ms' },
              { x: 332, label: '7ms' },
              { x: 432, label: '20ms' },
            ].map((tick) => (
              <g key={tick.label}>
                <line
                  x1={tick.x}
                  y1="38"
                  x2={tick.x}
                  y2="212"
                  stroke="var(--ds-line-subtle)"
                  strokeWidth="1"
                  strokeDasharray="3 4"
                />
                <text
                  x={tick.x}
                  y="230"
                  textAnchor="middle"
                  fontSize="10.5"
                  fontFamily="var(--ds-font-mono)"
                  fill="var(--ds-fg-subtle)"
                >
                  {tick.label}
                </text>
              </g>
            ))}

            <line
              x1={current.cursorX}
              y1="34"
              x2={current.cursorX}
              y2="214"
              stroke={current.overwritten ? 'var(--ds-err)' : 'var(--ds-cls)'}
              strokeWidth="1.8"
              opacity="0.7"
            />
            <rect
              x={current.cursorX - 28}
              y="238"
              width="56"
              height="16"
              rx="4"
              fill={current.overwritten ? 'var(--ds-err-wash)' : 'var(--ds-cls-wash)'}
            />
            <text
              x={current.cursorX}
              y="250"
              textAnchor="middle"
              fontSize="10"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill={current.overwritten ? 'var(--ds-err-text)' : 'var(--ds-cls-text)'}
            >
              {current.timeLabel.replace('t = ', '')}
            </text>

            <text
              x="16"
              y="76"
              fontSize="12.5"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg)"
            >
              Req A
            </text>
            <text
              x="16"
              y="92"
              fontSize="11"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-muted)"
            >
              Ana · 20ms
            </text>

            <rect
              x="112"
              y="62"
              width="66"
              height="36"
              rx="8"
              fill={mode === 'cls' ? 'var(--ds-cls-wash)' : 'var(--ds-bun-wash)'}
              stroke={mode === 'cls' ? 'var(--ds-cls)' : 'var(--ds-bun)'}
              strokeWidth={safeIdx === 0 ? 2.2 : 1.4}
            />
            <text
              x="145"
              y="84"
              textAnchor="middle"
              fontSize="11"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill={mode === 'cls' ? 'var(--ds-cls-text)' : 'var(--ds-bun-text)'}
            >
              start
            </text>

            <rect
              x="182"
              y="62"
              width="216"
              height="36"
              rx="8"
              fill="var(--ds-card)"
              stroke="var(--ds-line-strong)"
              strokeWidth="1.2"
              strokeDasharray="5 3"
              opacity={safeIdx >= 1 ? 1 : 0.4}
            />
            <text
              x="290"
              y="84"
              textAnchor="middle"
              fontSize="11"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-secondary)"
            >
              await db.query(20ms)
            </text>

            <rect
              x="402"
              y="62"
              width="58"
              height="36"
              rx="8"
              fill={
                isLeakedFinal
                  ? 'var(--ds-err-wash)'
                  : isIsolatedFinal
                    ? 'var(--ds-ok-wash)'
                    : 'var(--ds-card)'
              }
              stroke={
                isLeakedFinal
                  ? 'var(--ds-err)'
                  : isIsolatedFinal
                    ? 'var(--ds-ok)'
                    : 'var(--ds-line-strong)'
              }
              strokeWidth={safeIdx === 4 ? 2.2 : 1.3}
              opacity={safeIdx >= 4 ? 1 : 0.35}
            />
            <text
              x="431"
              y="78"
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill={
                isLeakedFinal
                  ? 'var(--ds-err-text)'
                  : isIsolatedFinal
                    ? 'var(--ds-ok-text)'
                    : 'var(--ds-fg-muted)'
              }
            >
              log()
            </text>
            <text
              x="431"
              y="91"
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill={
                isLeakedFinal
                  ? 'var(--ds-err-text)'
                  : isIsolatedFinal
                    ? 'var(--ds-ok-text)'
                    : 'var(--ds-fg-muted)'
              }
            >
              {current.anaRead ?? '---'}
            </text>

            <text
              x="16"
              y="162"
              fontSize="12.5"
              fontWeight="700"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg)"
            >
              Req B
            </text>
            <text
              x="16"
              y="178"
              fontSize="11"
              fontFamily="var(--ds-font-mono)"
              fill="var(--ds-fg-muted)"
            >
              Ben · 5ms
            </text>

            <g opacity={showBenPocket ? 1 : 0.3}>
              <rect
                x="220"
                y="148"
                width="54"
                height="36"
                rx="8"
                fill={mode === 'unsafe' ? 'var(--ds-err-wash)' : 'var(--ds-cls-wash)'}
                stroke={mode === 'unsafe' ? 'var(--ds-err)' : 'var(--ds-cls)'}
                strokeWidth={safeIdx === 2 ? 2.2 : 1.4}
              />
              <text
                x="247"
                y="170"
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="700"
                fontFamily="var(--ds-font-mono)"
                fill={mode === 'unsafe' ? 'var(--ds-err-text)' : 'var(--ds-cls-text)'}
              >
                {mode === 'unsafe' ? 'write!' : 'start'}
              </text>

              <rect
                x="278"
                y="148"
                width="36"
                height="36"
                rx="8"
                fill="var(--ds-card)"
                stroke="var(--ds-line-strong)"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <text
                x="296"
                y="170"
                textAnchor="middle"
                fontSize="10"
                fontFamily="var(--ds-font-mono)"
                fill="var(--ds-fg-secondary)"
              >
                db
              </text>

              <rect
                x="318"
                y="148"
                width="58"
                height="36"
                rx="8"
                fill={safeIdx >= 3 ? 'var(--ds-ok-wash)' : 'var(--ds-card)'}
                stroke={safeIdx >= 3 ? 'var(--ds-ok)' : 'var(--ds-line-strong)'}
                strokeWidth={safeIdx === 3 ? 2.2 : 1.3}
                opacity={safeIdx >= 3 ? 1 : 0.45}
              />
              <text
                x="347"
                y="164"
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="700"
                fontFamily="var(--ds-font-mono)"
                fill={safeIdx >= 3 ? 'var(--ds-ok-text)' : 'var(--ds-fg-muted)'}
              >
                log()
              </text>
              <text
                x="347"
                y="177"
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="700"
                fontFamily="var(--ds-font-mono)"
                fill={safeIdx >= 3 ? 'var(--ds-ok-text)' : 'var(--ds-fg-muted)'}
              >
                {current.benRead ?? '---'}
              </text>
            </g>

            {mode === 'unsafe' ? (
              <g>
                <rect
                  x="472"
                  y="74"
                  width="164"
                  height="96"
                  rx="12"
                  fill={current.overwritten ? 'var(--ds-err-wash)' : 'var(--ds-bun-wash)'}
                  stroke={current.overwritten ? 'var(--ds-err)' : 'var(--ds-bun)'}
                  strokeWidth={current.overwritten ? 2.4 : 1.8}
                />
                <text
                  x="554"
                  y="98"
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fontFamily="var(--ds-font-mono)"
                  fill={current.overwritten ? 'var(--ds-err-text)' : 'var(--ds-bun-text)'}
                >
                  let currentUser
                </text>
                <text
                  x="554"
                  y="128"
                  textAnchor="middle"
                  fontSize="20"
                  fontWeight="800"
                  fontFamily="var(--ds-font-mono)"
                  fill={current.overwritten ? 'var(--ds-err-text)' : 'var(--ds-fg)'}
                >
                  &apos;{current.sharedValue}&apos;
                </text>
                <text
                  x="554"
                  y="152"
                  textAnchor="middle"
                  fontSize="10.5"
                  fontFamily="var(--ds-font-mono)"
                  fill={current.overwritten ? 'var(--ds-err-text)' : 'var(--ds-fg-muted)'}
                >
                  {current.overwritten ? 'Overwritten by Ben!' : '1 global slot'}
                </text>

                {safeIdx >= 4 ? (
                  <path
                    d="M 460 80 L 472 104"
                    fill="none"
                    stroke="var(--ds-err)"
                    strokeWidth="2.2"
                    strokeDasharray="4 3"
                  />
                ) : null}
                {safeIdx >= 2 ? (
                  <path
                    d="M 376 166 C 424 166, 424 134, 472 134"
                    fill="none"
                    stroke="var(--ds-err)"
                    strokeWidth="1.8"
                    opacity={safeIdx === 2 ? 1 : 0.45}
                  />
                ) : null}
              </g>
            ) : (
              <g>
                <rect
                  x="472"
                  y="48"
                  width="164"
                  height="64"
                  rx="11"
                  fill={isIsolatedFinal ? 'var(--ds-ok-wash)' : 'var(--ds-cls-wash)'}
                  stroke={isIsolatedFinal ? 'var(--ds-ok)' : 'var(--ds-cls)'}
                  strokeWidth={safeIdx === 0 || safeIdx === 4 ? 2.2 : 1.6}
                />
                <text
                  x="554"
                  y="69"
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fontFamily="var(--ds-font-mono)"
                  fill={isIsolatedFinal ? 'var(--ds-ok-text)' : 'var(--ds-cls-text)'}
                >
                  Pocket A (sealed)
                </text>
                <text
                  x="554"
                  y="94"
                  textAnchor="middle"
                  fontSize="14.5"
                  fontWeight="800"
                  fontFamily="var(--ds-font-mono)"
                  fill={isIsolatedFinal ? 'var(--ds-ok-text)' : 'var(--ds-fg)'}
                >
                  user: &apos;Ana&apos;
                </text>

                <rect
                  x="472"
                  y="134"
                  width="164"
                  height="64"
                  rx="11"
                  fill={safeIdx >= 3 ? 'var(--ds-ok-wash)' : 'var(--ds-cls-wash)'}
                  stroke={safeIdx >= 3 ? 'var(--ds-ok)' : 'var(--ds-cls)'}
                  strokeWidth={safeIdx === 2 || safeIdx === 3 ? 2.2 : 1.5}
                  opacity={showBenPocket ? 1 : 0.3}
                />
                <text
                  x="554"
                  y="155"
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fontFamily="var(--ds-font-mono)"
                  fill={safeIdx >= 3 ? 'var(--ds-ok-text)' : 'var(--ds-cls-text)'}
                >
                  Pocket B (sealed)
                </text>
                <text
                  x="554"
                  y="180"
                  textAnchor="middle"
                  fontSize="14.5"
                  fontWeight="800"
                  fontFamily="var(--ds-font-mono)"
                  fill={safeIdx >= 3 ? 'var(--ds-ok-text)' : 'var(--ds-fg)'}
                >
                  user: &apos;Ben&apos;
                </text>

                <path
                  d="M 460 80 L 472 80"
                  fill="none"
                  stroke={isIsolatedFinal ? 'var(--ds-ok)' : 'var(--ds-cls)'}
                  strokeWidth="2.2"
                  opacity={safeIdx >= 4 ? 1 : 0.3}
                />
                <path
                  d="M 376 166 L 472 166"
                  fill="none"
                  stroke={safeIdx >= 3 ? 'var(--ds-ok)' : 'var(--ds-cls)'}
                  strokeWidth="2.2"
                  opacity={showBenPocket ? (safeIdx >= 3 ? 1 : 0.45) : 0.2}
                />
              </g>
            )}
          </svg>
        </div>
      }
    />
  );
}

'use client';

import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  FileCode2,
  FolderOpen,
  PanelLeft,
  Play,
  TerminalSquare,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { HighlightedBlock, HighlightedLine } from './syntax-tokens';

type TrackId = 'functional' | 'class';
type DiffKind = 'add' | 'del';
type OutputTab = 'response' | 'headers' | 'trace';

interface TypePeek {
  readonly symbol: string;
  readonly signature: string;
  readonly note: string;
}

interface EditorLine {
  readonly n: number;
  readonly text: string;
  readonly diff?: DiffKind;
  readonly peek?: TypePeek;
}

interface WorkbenchFile {
  readonly path: string;
  readonly label: string;
  readonly lines: readonly EditorLine[];
}

interface TraceStep {
  readonly time: string;
  readonly stage: string;
  readonly detail?: string;
  readonly tone?: 'ok' | 'track';
}

interface WorkbenchTrack {
  readonly id: TrackId;
  readonly label: string;
  readonly symbol: string;
  readonly accentVar: string;
  readonly textVar: string;
  readonly washVar: string;
  readonly borderVar: string;
  readonly files: readonly WorkbenchFile[];
  readonly curl: string;
  readonly responseJson: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly trace: readonly TraceStep[];
}

const WORKBENCH_TRACKS: readonly WorkbenchTrack[] = [
  {
    id: 'functional',
    label: 'Functional',
    symbol: 'ƒ',
    accentVar: 'var(--ds-fn)',
    textVar: 'var(--ds-fn-text)',
    washVar: 'var(--ds-fn-wash)',
    borderVar: 'var(--ds-fn-border)',
    curl: `curl -sS http://localhost:8080/api/users/42 -H "x-request-id: req_72a"`,
    responseJson: `{\n  "id": "42",\n  "name": "Ada Lovelace",\n  "track": "functional",\n  "runtime": "bun"\n}`,
    headers: [
      ['content-type', 'application/json; charset=utf-8'],
      ['x-request-id', 'req_72a'],
      ['x-response-time', '0.4ms'],
      ['cache-control', 'no-store'],
    ],
    trace: [
      { time: '0.0ms', stage: 'Bun.serve', detail: 'GET /api/users/42' },
      { time: '0.1ms', stage: 'requestId middleware', detail: 'req_72a' },
      { time: '0.2ms', stage: 'Segment Trie matched', detail: '/api/users/:id<int>', tone: 'track' },
      { time: '0.4ms', stage: 'Response flushed', detail: '200 OK · 76 B', tone: 'ok' },
    ],
    files: [
      {
        path: 'src/app.ts',
        label: 'app.ts',
        lines: [
          { n: 1, text: "import { createApp } from 'nextrush';" },
          { n: 2, text: "import { toFetchHandler } from 'nextrush/fetch';" },
          { n: 3, text: "import { usersRouter } from './routes/users';" },
          {
            n: 4,
            text: "import { onAppError } from './errors';",
            diff: 'add',
          },
          { n: 5, text: '' },
          {
            n: 6,
            text: 'export const app = createApp();',
            peek: {
              symbol: 'createApp',
              signature: 'createApp(opts?: AppOptions): Application',
              note: 'Web-Standard app container with zero node:* dependencies.',
            },
          },
          { n: 7, text: "app.route('/api/users', usersRouter);" },
          { n: 8, text: 'app.setErrorHandler(onAppError);', diff: 'add' },
          { n: 9, text: '' },
          { n: 10, text: 'export default { port: 8080, fetch: toFetchHandler(app) };' },
        ],
      },
      {
        path: 'src/routes/users.ts',
        label: 'users.ts',
        lines: [
          { n: 1, text: "import { createRouter } from 'nextrush';" },
          { n: 2, text: '' },
          { n: 3, text: 'export const usersRouter = createRouter();' },
          { n: 4, text: '' },
          {
            n: 5,
            text: "usersRouter.get('/:id<int>', (ctx) => {",
            diff: 'add',
            peek: {
              symbol: 'ctx',
              signature: 'Context<{ params: { id: string } }>',
              note: '<int> constraint validates digits in the router before handler runs.',
            },
          },
          { n: 6, text: "  return ctx.json({ id: ctx.params.id, track: 'functional' });" },
          { n: 7, text: '});' },
        ],
      },
      {
        path: 'src/errors.ts',
        label: 'errors.ts',
        lines: [
          { n: 1, text: "import { toErrorEnvelope } from '@nextrush/errors';" },
          { n: 2, text: '' },
          {
            n: 3,
            text: 'export function onAppError(err: unknown, ctx: Context) {',
            peek: {
              symbol: 'toErrorEnvelope',
              signature: 'toErrorEnvelope(err: unknown, opts?: EnvelopeOptions): ErrorEnvelopeV1',
              note: 'Outputs nextrush.error.v1 and hides internal host/stack details in prod.',
            },
          },
          { n: 4, text: '  const payload = toErrorEnvelope(err);' },
          { n: 5, text: '  return ctx.json(payload, payload.status);' },
          { n: 6, text: '}' },
        ],
      },
    ],
  },
  {
    id: 'class',
    label: 'Class-Based',
    symbol: '@',
    accentVar: 'var(--ds-cls)',
    textVar: 'var(--ds-cls-text)',
    washVar: 'var(--ds-cls-wash)',
    borderVar: 'var(--ds-cls-border)',
    curl: `curl -sS http://localhost:8080/api/users/42 -H "x-request-id: req_94c"`,
    responseJson: `{\n  "id": "42",\n  "name": "Grace Hopper",\n  "track": "class",\n  "runtime": "bun"\n}`,
    headers: [
      ['content-type', 'application/json; charset=utf-8'],
      ['x-request-id', 'req_94c'],
      ['x-response-time', '0.5ms'],
      ['x-di-scope', 'singleton'],
    ],
    trace: [
      { time: '0.0ms', stage: 'Bun.serve', detail: 'GET /api/users/42' },
      { time: '0.1ms', stage: 'DI resolved', detail: 'UsersController via static inject', tone: 'track' },
      { time: '0.3ms', stage: 'UsersService.findById', detail: '"42"' },
      { time: '0.5ms', stage: 'Auto-serialized', detail: 'plain object (200 OK)', tone: 'ok' },
    ],
    files: [
      {
        path: 'src/app.module.ts',
        label: 'app.module.ts',
        lines: [
          { n: 1, text: "import { createApp } from 'nextrush';" },
          { n: 2, text: "import { toFetchHandler } from 'nextrush/fetch';" },
          { n: 3, text: "import { registerControllers } from 'nextrush/class';" },
          { n: 4, text: "import { UsersController } from './users.controller';" },
          { n: 5, text: '' },
          { n: 6, text: 'export const app = createApp();' },
          {
            n: 7,
            text: 'registerControllers(app, [UsersController]);',
            diff: 'add',
            peek: {
              symbol: 'registerControllers',
              signature: 'registerControllers(app: Application, controllers: readonly Constructor[]): void',
              note: 'Zero reflect-metadata needed; uses static readonly inject.',
            },
          },
          { n: 8, text: 'export default { port: 8080, fetch: toFetchHandler(app) };' },
        ],
      },
      {
        path: 'src/users.controller.ts',
        label: 'users.controller.ts',
        lines: [
          { n: 1, text: "import { Controller, Get, Param } from 'nextrush/class';" },
          { n: 2, text: "import { UsersService } from './users.service';" },
          { n: 3, text: '' },
          { n: 4, text: "@Controller('/api/users')" },
          { n: 5, text: 'export class UsersController {' },
          {
            n: 6,
            text: '  static readonly inject = [UsersService] as const;',
            diff: 'add',
            peek: {
              symbol: 'inject',
              signature: 'readonly [typeof UsersService]',
              note: 'Type-safe DI token list works without emitDecoratorMetadata.',
            },
          },
          { n: 7, text: '  constructor(private readonly users: UsersService) {}' },
          { n: 8, text: '' },
          { n: 9, text: "  @Get('/:id<int>')" },
          { n: 10, text: "  findOne(@Param('id') id: string) {" },
          { n: 11, text: '    return this.users.findById(id);' },
          { n: 12, text: '  }' },
          { n: 13, text: '}' },
        ],
      },
      {
        path: 'src/users.service.ts',
        label: 'users.service.ts',
        lines: [
          { n: 1, text: 'export class UsersService {' },
          { n: 2, text: '  findById(id: string) {' },
          { n: 3, text: "    return { id, name: 'Grace Hopper', track: 'class' };", diff: 'add' },
          { n: 4, text: '  }' },
          { n: 5, text: '}' },
        ],
      },
    ],
  },
] as const;

export function CodeWorkbench() {
  const [trackId, setTrackId] = useState<TrackId>('functional');
  const [fileIndex, setFileIndex] = useState(0);
  const [railOpen, setRailOpen] = useState(true);
  const [outputTab, setOutputTab] = useState<OutputTab>('response');
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const [runCount, setRunCount] = useState(0);
  const [runNotice, setRunNotice] = useState('');
  const [copyState, setCopyState] = useState<'idle' | 'code' | 'curl' | 'err'>('idle');
  const rootRef = useRef<HTMLDivElement>(null);

  const track = WORKBENCH_TRACKS.find((t) => t.id === trackId) ?? WORKBENCH_TRACKS[0];
  const file = track.files[fileIndex] ?? track.files[0];
  const crumbs = file.path.split('/');

  useEffect(() => {
    const onKey = (event: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPeekKey(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const switchTrack = (next: TrackId) => {
    setTrackId(next);
    setFileIndex(0);
    setPeekKey(null);
    setRunNotice('');
  };

  const handleFileKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const count = track.files.length;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setFileIndex((i) => (i + 1) % count);
      setPeekKey(null);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setFileIndex((i) => (i - 1 + count) % count);
      setPeekKey(null);
    }
  };

  const handleOutputTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const order: OutputTab[] = ['response', 'headers', 'trace'];
    const idx = order.indexOf(outputTab);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      setOutputTab(order[(idx + 1) % order.length]);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setOutputTab(order[(idx - 1 + order.length) % order.length]);
    }
  };

  const copyPayload = async (text: string, kind: 'code' | 'curl') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState(kind);
      window.setTimeout(() => setCopyState('idle'), 1500);
    } catch {
      setCopyState('err');
      window.setTimeout(() => setCopyState('idle'), 2000);
    }
  };

  const handleRun = () => {
    setRunCount((c) => c + 1);
    setOutputTab('response');
    setRunNotice(`Simulated ${file.label.includes('error') ? '400 Bad Request' : '200 OK'} for ${track.label} GET /api/users/42.`);
  };

  const isErrorFile = file.label.includes('error');
  const displayStatus = isErrorFile ? '400 Bad Request' : '200 OK';
  const displayJson = isErrorFile
    ? JSON.stringify(
        {
          version: 'nextrush.error.v1',
          status: 400,
          code: 'INVALID_USER_ID',
          message: 'Route parameter :id<int> must be a positive integer.',
          fix: 'Pass a numeric ID like GET /api/users/42.',
        },
        null,
        2,
      )
    : track.responseJson;

  return (
    <div ref={rootRef} className="ds-bezel not-prose my-6 min-w-0">
      <div className="ds-bezel-inner overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRailOpen((o) => !o)}
              aria-expanded={railOpen}
              aria-label={railOpen ? 'Hide file rail' : 'Show file rail'}
              className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
            >
              <PanelLeft className="size-4" aria-hidden="true" />
            </button>

            <fieldset className="m-0 flex rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <legend className="sr-only">Choose pure code track</legend>
              {WORKBENCH_TRACKS.map((t) => {
                const active = t.id === trackId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => switchTrack(t.id)}
                    className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-xs font-semibold transition-colors"
                    style={{
                      backgroundColor: active ? t.washVar : 'transparent',
                      color: active ? t.textVar : 'var(--ds-fg-muted)',
                    }}
                  >
                    {t.symbol} {t.label}
                  </button>
                );
              })}
            </fieldset>

            <span className="hidden rounded bg-[var(--ds-page)] px-2 py-0.5 font-mono text-[10px] text-[var(--ds-fg-muted)] sm:inline">
              Illustrative simulation
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleRun}
              className="ds-focus ds-btn-primary inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 font-mono text-xs font-semibold"
            >
              <Play className="size-3.5" aria-hidden="true" />
              Run
            </button>
            <button
              type="button"
              onClick={() => copyPayload(track.curl, 'curl')}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
            >
              {copyState === 'curl' ? (
                <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
              ) : (
                <TerminalSquare className="size-3.5" aria-hidden="true" />
              )}
              {copyState === 'curl' ? 'cURL copied' : 'Copy cURL'}
            </button>
            <button
              type="button"
              onClick={() => copyPayload(file.lines.map((l) => l.text).join('\n'), 'code')}
              aria-label={`Copy ${file.path}`}
              className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
            >
              {copyState === 'code' ? (
                <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
              ) : copyState === 'err' ? (
                <AlertCircle className="size-3.5 text-[var(--ds-err-text)]" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
              {copyState === 'code' ? 'Copied' : copyState === 'err' ? 'Copy failed' : 'Copy'}
            </button>
          </div>
        </div>

        <span className="sr-only" aria-live="polite">
          {copyState === 'code'
            ? `Copied ${file.path}`
            : copyState === 'curl'
              ? 'Copied cURL command'
              : copyState === 'err'
                ? 'Clipboard unavailable'
                : runNotice}
        </span>

        <div
          className={`grid min-w-0 ${railOpen ? 'md:grid-cols-[185px_minmax(0,1fr)]' : 'grid-cols-1'}`}
        >
          {railOpen ? (
            <nav
              aria-label="Project files"
              className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-sidebar)] p-2 md:border-b-0 md:border-r"
            >
              <div className="mb-1.5 flex items-center gap-1.5 px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                <FolderOpen className="size-3.5" aria-hidden="true" />
                <span>nextrush-api</span>
              </div>
              <ul className="space-y-0.5">
                {track.files.map((item, idx) => {
                  const active = idx === fileIndex;
                  return (
                    <li key={item.path}>
                      <button
                        type="button"
                        onClick={() => {
                          setFileIndex(idx);
                          setPeekKey(null);
                        }}
                        className="ds-focus flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left font-mono text-[11.5px] transition-colors"
                        style={{
                          backgroundColor: active ? track.washVar : 'transparent',
                          color: active ? track.textVar : 'var(--ds-fg-secondary)',
                          fontWeight: active ? 600 : 400,
                        }}
                      >
                        <FileCode2 className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          ) : null}

          <div className="flex min-w-0 max-w-full flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-2 pt-1.5">
              <div
                role="tablist"
                tabIndex={-1}
                aria-label={`${track.label} project files`}
                onKeyDown={handleFileKey}
                className="flex min-w-0 flex-wrap items-center gap-1"
              >
                {track.files.map((item, idx) => {
                  const active = idx === fileIndex;
                  return (
                    <button
                      key={item.path}
                      id={`wb-tab-${track.id}-${idx}`}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      aria-controls={`wb-panel-${track.id}`}
                      tabIndex={active ? 0 : -1}
                      onClick={() => {
                        setFileIndex(idx);
                        setPeekKey(null);
                      }}
                      className="ds-focus relative min-h-8 cursor-pointer rounded-t-md border-x border-t px-3 font-mono text-[11.5px] transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--ds-card)' : 'transparent',
                        borderColor: active ? 'var(--ds-line-subtle)' : 'transparent',
                        color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                      }}
                    >
                      {active ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 top-0 h-[2px] rounded-t"
                          style={{ backgroundColor: track.accentVar }}
                        />
                      ) : null}
                      {item.label}
                    </button>
                  );
                })}
              </div>

              <div className="hidden items-center gap-1 pb-1.5 pr-1 font-mono text-[10.5px] text-[var(--ds-fg-subtle)] sm:flex">
                {crumbs.map((part, idx) => (
                  <span key={`${file.path}-${part}`} className="inline-flex items-center gap-1">
                    {idx > 0 ? <ChevronRight className="size-3" aria-hidden="true" /> : null}
                    <button
                      type="button"
                      onClick={() => setRailOpen(true)}
                      className="ds-focus inline-flex min-h-6 cursor-pointer items-center rounded px-1.5 hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
                    >
                      {part}
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div
              id={`wb-panel-${track.id}`}
              role="tabpanel"
              aria-labelledby={`wb-tab-${track.id}-${fileIndex}`}
              className="ds-thin-scroll min-w-0 max-w-full overflow-x-auto bg-[var(--ds-card)] py-3 font-mono text-[12px] leading-7"
            >
              {file.lines.map((line) => {
                const isAdd = line.diff === 'add';
                const isDel = line.diff === 'del';
                const linePeekKey = `${file.path}:${line.n}`;
                const peekOpen = peekKey === linePeekKey;
                return (
                  <div
                    key={linePeekKey}
                    className="relative"
                    style={{
                      backgroundColor: isAdd
                        ? 'var(--ds-diff-add-bg)'
                        : isDel
                          ? 'var(--ds-diff-del-bg)'
                          : undefined,
                    }}
                  >
                    <div className="flex min-w-max items-center gap-2 px-3">
                      <span
                        className="w-3 shrink-0 select-none text-center text-[11px] font-bold"
                        style={{
                          color: isAdd
                            ? 'var(--ds-diff-add-fg)'
                            : isDel
                              ? 'var(--ds-diff-del-fg)'
                              : 'transparent',
                        }}
                      >
                        {isAdd ? (
                          <>
                            +<span className="sr-only"> added</span>
                          </>
                        ) : isDel ? (
                          <>
                            -<span className="sr-only"> removed</span>
                          </>
                        ) : (
                          ' '
                        )}
                      </span>
                      <span className="w-6 shrink-0 select-none border-r border-[var(--ds-line-subtle)] pr-2.5 text-right text-[10.5px] tabular-nums text-[var(--ds-fg-subtle)]">
                        {line.n}
                      </span>
                      <code className="whitespace-pre pr-4">
                        <HighlightedLine text={line.text || ' '} />
                      </code>
                      {line.peek ? (
                        <button
                          type="button"
                          onMouseEnter={() => setPeekKey(linePeekKey)}
                          onFocus={() => setPeekKey(linePeekKey)}
                          onClick={() => setPeekKey(peekOpen ? null : linePeekKey)}
                          aria-expanded={peekOpen}
                          aria-label={`Inspect TypeScript type for ${line.peek.symbol}`}
                          className="ds-focus ml-auto inline-flex min-h-6 shrink-0 cursor-pointer items-center rounded border px-1.5 text-[10px] font-medium transition-colors"
                          style={{
                            borderColor: peekOpen ? track.borderVar : 'var(--ds-line)',
                            backgroundColor: peekOpen ? track.washVar : 'var(--ds-page)',
                            color: peekOpen ? track.textVar : 'var(--ds-fg-muted)',
                          }}
                        >
                          TS: {line.peek.symbol}
                        </button>
                      ) : null}
                    </div>
                    {line.peek && peekOpen ? (
                      <section
                        aria-label={`Type info for ${line.peek.symbol}`}
                        className="mx-3 mb-2 mt-1 max-w-xl rounded-lg border bg-[var(--ds-elevated)] px-3 py-2 text-[11.5px] leading-snug"
                        style={{
                          borderColor: track.borderVar,
                          boxShadow: 'var(--ds-shadow-l3)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <code className="font-mono font-semibold text-[var(--ds-syn-type)]">
                            {line.peek.signature}
                          </code>
                          <button
                            type="button"
                            onClick={() => setPeekKey(null)}
                            className="ds-focus min-h-6 cursor-pointer rounded px-1.5 text-[10px] text-[var(--ds-fg-muted)] hover:bg-[var(--ds-page)] hover:text-[var(--ds-fg)]"
                          >
                            Esc
                          </button>
                        </div>
                        <p className="mt-1 font-sans text-xs text-[var(--ds-fg-secondary)]">
                          {line.peek.note}
                        </p>
                      </section>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="border-t border-[var(--ds-line-subtle)] bg-[var(--ds-card)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] px-3 py-1.5">
                <div
                  role="tablist"
                  tabIndex={-1}
                  aria-label="Simulated request output"
                  onKeyDown={handleOutputTabKey}
                  className="flex items-center gap-1"
                >
                  {(
                    [
                      ['response', 'Response'],
                      ['headers', 'Headers'],
                      ['trace', 'Trace'],
                    ] as const
                  ).map(([id, label]) => {
                    const active = outputTab === id;
                    return (
                      <button
                        key={id}
                        id={`wb-out-tab-${id}`}
                        role="tab"
                        type="button"
                        aria-selected={active}
                        aria-controls={`wb-out-panel-${id}`}
                        tabIndex={active ? 0 : -1}
                        onClick={() => setOutputTab(id)}
                        className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-medium transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--ds-elevated)' : 'transparent',
                          color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold ${
                      isErrorFile
                        ? 'bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]'
                        : 'bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                    }`}
                  >
                    {displayStatus}
                  </span>
                  <span className="tabular-nums text-[var(--ds-fg-muted)]">
                    {track.id === 'functional' ? '0.4ms' : '0.5ms'}
                  </span>
                  {runCount > 0 ? (
                    <span className="tabular-nums text-[var(--ds-fg-subtle)]">· run #{runCount}</span>
                  ) : null}
                </span>
              </div>

              <div
                key={`${track.id}-${outputTab}-${runCount}-${isErrorFile ? 'err' : 'ok'}`}
                id={`wb-out-panel-${outputTab}`}
                role="tabpanel"
                aria-labelledby={`wb-out-tab-${outputTab}`}
                className="ds-run-flash p-3.5"
              >
                {outputTab === 'response' ? (
                  <pre className="ds-thin-scroll overflow-x-auto rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-3.5 font-mono text-xs leading-relaxed">
                    <code>
                      <HighlightedBlock code={displayJson} mode="json" />
                    </code>
                  </pre>
                ) : outputTab === 'headers' ? (
                  <dl className="divide-y divide-[var(--ds-line-subtle)] overflow-hidden rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] font-mono text-xs">
                    {track.headers.map(([k, v]) => (
                      <div
                        key={k}
                        className="grid grid-cols-[minmax(140px,190px)_minmax(0,1fr)] items-center gap-3 px-3.5 py-2.5"
                      >
                        <dt className="truncate font-medium text-[var(--ds-fg-muted)]">{k}</dt>
                        <dd className="min-w-0 break-all font-medium text-[var(--ds-syn-str)]">
                          {v}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <ol className="m-0 list-none divide-y divide-[var(--ds-line-subtle)] overflow-hidden rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0 font-mono text-xs">
                    {track.trace.map((step, idx) => {
                      const isOk = step.tone === 'ok';
                      const isTrack = step.tone === 'track';
                      return (
                        <li
                          key={`${step.time}-${step.stage}`}
                          className="flex flex-wrap items-center gap-2.5 px-3.5 py-2.5"
                        >
                          <span
                            className="inline-flex min-w-[3.4rem] shrink-0 justify-center rounded border px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums"
                            style={{
                              backgroundColor: isOk
                                ? 'var(--ds-ok-wash)'
                                : isTrack
                                  ? track.washVar
                                  : 'var(--ds-page)',
                              borderColor: isOk
                                ? 'var(--ds-ok-border)'
                                : isTrack
                                  ? track.borderVar
                                  : 'var(--ds-line)',
                              color: isOk
                                ? 'var(--ds-ok-text)'
                                : isTrack
                                  ? track.textVar
                                  : 'var(--ds-fg-muted)',
                            }}
                          >
                            {step.time}
                          </span>
                          <span className="text-[10px] tabular-nums text-[var(--ds-fg-subtle)]">
                            {idx + 1}.
                          </span>
                          <span className="font-semibold text-[var(--ds-fg)]">{step.stage}</span>
                          {step.detail ? (
                            <>
                              <span
                                aria-hidden="true"
                                className="text-[var(--ds-fg-subtle)]"
                              >
                                →
                              </span>
                              <span
                                className={
                                  isOk
                                    ? 'font-medium text-[var(--ds-ok-text)]'
                                    : isTrack
                                      ? 'font-medium'
                                      : 'text-[var(--ds-fg-secondary)]'
                                }
                                style={isTrack ? { color: track.textVar } : undefined}
                              >
                                {step.detail}
                              </span>
                            </>
                          ) : null}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

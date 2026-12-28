'use client';

import { AlertCircle, Check, Copy, RotateCcw, Terminal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';

interface PlainRow {
  readonly kind: 'kv' | 'route' | 'error' | 'diff-add' | 'diff-mod' | 'ok';
  readonly col1: string;
  readonly col2: string;
  readonly col3?: string;
}

interface CliDemo {
  readonly cmd: string;
  readonly title: string;
  readonly promptArgs: string;
  readonly summary: string;
  readonly schema: string;
  readonly exitCode: number;
  readonly statusLabel: string;
  readonly plainRows: readonly PlainRow[];
  readonly json: string;
}

const CLI_DEMOS: readonly CliDemo[] = [
  {
    cmd: 'dev',
    title: 'dev',
    promptArgs: 'dev',
    summary: 'Auto-restarting dev server tuned for Bun-first feedback loops.',
    schema: 'nextrush.dev.v1',
    exitCode: 0,
    statusLabel: 'exit 0',
    plainRows: [
      { kind: 'ok', col1: 'READY', col2: 'NextRush v4.4.0 · Bun', col3: '42ms' },
      { kind: 'kv', col1: 'Listening', col2: 'http://localhost:8080' },
      { kind: 'kv', col1: 'Routes', col2: '6 mounted from src/app.ts' },
      { kind: 'kv', col1: 'Watching', col2: 'src/**/*.ts' },
    ],
    json: `{\n  "event": "dev.ready",\n  "runtime": "bun",\n  "url": "http://localhost:8080",\n  "routes": 6,\n  "readyMs": 42\n}`,
  },
  {
    cmd: 'routes',
    title: 'routes',
    promptArgs: 'routes --plain',
    summary: 'Deterministic route table snapshot for humans and AI agents.',
    schema: 'nextrush.routes.v1',
    exitCode: 0,
    statusLabel: 'exit 0',
    plainRows: [
      { kind: 'route', col1: 'GET', col2: '/health', col3: 'healthHandler' },
      { kind: 'route', col1: 'POST', col2: '/api/chat', col3: 'streamChatHandler' },
      { kind: 'route', col1: 'GET', col2: '/api/users/:id', col3: 'getUserHandler' },
      { kind: 'route', col1: 'DELETE', col2: '/api/users/:id', col3: 'deleteUserHandler' },
    ],
    json: `{\n  "schema": "nextrush.routes.v1",\n  "count": 4,\n  "routes": [\n    { "method": "GET", "path": "/health" },\n    { "method": "POST", "path": "/api/chat" }\n  ]\n}`,
  },
  {
    cmd: 'request',
    title: 'request',
    promptArgs: 'request GET /api/users/999 --plain',
    summary: 'Hit endpoints in-memory without binding a port or starting curl.',
    schema: 'nextrush.error.v1',
    exitCode: 1,
    statusLabel: 'status 404 · exit 1',
    plainRows: [
      { kind: 'error', col1: '404', col2: 'Not Found · /api/users/999', col3: '0.8ms' },
      { kind: 'kv', col1: 'code', col2: 'NOT_FOUND' },
      { kind: 'kv', col1: 'fix', col2: 'Check route table & method.' },
    ],
    json: `{\n  "schema": "nextrush.error.v1",\n  "code": "NOT_FOUND",\n  "status": 404,\n  "fix": "Verify the method and path.",\n  "docs": "/docs/errors#NOT_FOUND"\n}`,
  },
  {
    cmd: 'diff',
    title: 'diff',
    promptArgs: 'diff --plain',
    summary: 'Catch accidental breaking route or contract edits against git.',
    schema: 'nextrush.diff.v1',
    exitCode: 0,
    statusLabel: 'exit 0',
    plainRows: [
      { kind: 'diff-add', col1: '+', col2: 'POST /api/webhooks/stripe', col3: 'added' },
      { kind: 'diff-mod', col1: '~', col2: 'GET /api/users/:id', col3: 'schema' },
      { kind: 'ok', col1: 'OK', col2: '0 breaking removals detected' },
    ],
    json: `{\n  "schema": "nextrush.diff.v1",\n  "added": ["POST /api/webhooks/stripe"],\n  "removed": [],\n  "breaking": false\n}`,
  },
] as const;

function badgeColor(text: string): { bg: string; fg: string } {
  if (text === 'GET') return { bg: 'var(--ds-info-wash)', fg: 'var(--ds-info-text)' };
  if (text === 'POST' || text === 'READY' || text === 'OK' || text === '+') {
    return { bg: 'var(--ds-ok-wash)', fg: 'var(--ds-ok-text)' };
  }
  if (text === 'DELETE' || text === '404') return { bg: 'var(--ds-err-wash)', fg: 'var(--ds-err-text)' };
  return { bg: 'var(--ds-warn-wash)', fg: 'var(--ds-warn-text)' };
}

export function TerminalPreview() {
  const [activeCmd, setActiveCmd] = useState('routes');
  const [mode, setMode] = useState<'plain' | 'json' | 'split'>('split');
  const [replayKey, setReplayKey] = useState(0);
  const [replayMaxLines, setReplayMaxLines] = useState(0);
  const [visibleCount, setVisibleCount] = useState(99);
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'err'>('idle');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const demo = CLI_DEMOS.find((d) => d.cmd === activeCmd) ?? CLI_DEMOS[0];
  const jsonLines = demo.json.split('\n');
  const tailArgs = demo.promptArgs.startsWith(demo.title)
    ? demo.promptArgs.slice(demo.title.length).trim()
    : demo.promptArgs;

  const triggerReplay = (nextCmd?: string) => {
    const targetCmd = nextCmd ?? activeCmd;
    const targetDemo = CLI_DEMOS.find((d) => d.cmd === targetCmd) ?? CLI_DEMOS[0];
    if (nextCmd) setActiveCmd(nextCmd);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisibleCount(99);
      return;
    }
    const targetCount = Math.max(targetDemo.plainRows.length, targetDemo.json.split('\n').length);
    setVisibleCount(0);
    setReplayMaxLines(targetCount);
    setReplayKey((k) => k + 1);
    if (targetCount <= 0) setVisibleCount(99);
  };

  useEffect(() => {
    if (replayKey === 0 || replayMaxLines <= 0) return;
    let step = 0;
    const id = window.setInterval(() => {
      step += 1;
      setVisibleCount(step >= replayMaxLines ? 99 : step);
      if (step >= replayMaxLines) window.clearInterval(id);
    }, 75);
    return () => window.clearInterval(id);
  }, [replayKey, replayMaxLines]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(`nextrush ${demo.promptArgs}`);
      setCopyState('ok');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyState('idle'), 1500);
    } catch {
      setCopyState('err');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopyState('idle'), 2000);
    }
  };

  return (
    <div className="ds-bezel not-prose my-6 min-w-0">
      <div className="ds-bezel-inner overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Terminal className="size-4 shrink-0 text-[var(--ds-bun-text)]" aria-hidden="true" />
            <span className="font-mono text-xs font-medium text-[var(--ds-fg)]">~/my-api</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ds-bun-wash)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ds-bun-text)]">
              <span className="size-1.5 rounded-full bg-[var(--ds-bun)]" aria-hidden="true" />
              bun · illustrative
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <fieldset className="m-0 flex rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <legend className="sr-only">CLI output format</legend>
              {(
                [
                  ['plain', 'Human'],
                  ['json', 'Agent'],
                  ['split', 'Split'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => setMode(id)}
                  className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-medium transition-colors"
                  style={{
                    backgroundColor: mode === id ? 'var(--ds-elevated)' : 'transparent',
                    color: mode === id ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                  }}
                >
                  {label}
                </button>
              ))}
            </fieldset>
            <button
              type="button"
              onClick={() => triggerReplay()}
              aria-label="Replay CLI command output"
              className="ds-focus inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs font-medium text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span className="hidden sm:inline">Replay</span>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              aria-label={
                copyState === 'ok'
                  ? 'CLI command copied'
                  : copyState === 'err'
                    ? 'Copy failed: clipboard unavailable'
                    : 'Copy CLI command'
              }
              className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
            >
              {copyState === 'ok' ? (
                <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
              ) : copyState === 'err' ? (
                <AlertCircle className="size-3.5 text-[var(--ds-err-text)]" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <span className="sr-only" aria-live="polite">
          {copyState === 'ok'
            ? `Copied nextrush ${demo.promptArgs}`
            : copyState === 'err'
              ? 'Clipboard unavailable. Select command text to copy.'
              : ''}
        </span>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3.5 py-2">
          {CLI_DEMOS.map((item) => {
            const active = item.cmd === activeCmd;
            return (
              <button
                key={item.cmd}
                type="button"
                aria-pressed={active}
                onClick={() => triggerReplay(item.cmd)}
                className="ds-focus min-h-8 cursor-pointer rounded-md border px-2.5 font-mono text-xs font-medium transition-colors"
                style={{
                  borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line-subtle)',
                  backgroundColor: active ? 'var(--ds-fn-wash)' : 'var(--ds-page)',
                  color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
                }}
              >
                nextrush {item.title}
              </button>
            );
          })}
          <span className="ml-auto hidden text-xs text-[var(--ds-fg-muted)] lg:inline">
            {demo.summary}
          </span>
        </div>

        <div className="bg-[var(--ds-code)] p-4" style={{ boxShadow: 'var(--ds-inner-well)' }}>
          <div className="mb-3 flex items-center gap-2 overflow-x-auto whitespace-nowrap font-mono text-[13px]">
            <span className="font-bold text-[var(--ds-fn-text)]" aria-hidden="true">❯</span>
            <span className="font-semibold text-[var(--ds-fg)]">nextrush</span>
            <span className="text-[var(--ds-syn-fn)]">{demo.title}</span>
            {tailArgs ? <span className="text-[var(--ds-syn-str)]">{tailArgs}</span> : null}
          </div>

          <div className={mode === 'split' ? 'grid gap-3 md:grid-cols-2' : 'grid gap-3'}>
            {mode !== 'json' ? (
              <div className="ds-thin-scroll min-w-0 overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
                <div className="mb-2 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  <span>Human (--plain)</span>
                  <span
                    className="rounded px-1.5 py-0.5 font-semibold"
                    style={{
                      backgroundColor: demo.exitCode === 0 ? 'var(--ds-ok-wash)' : 'var(--ds-err-wash)',
                      color: demo.exitCode === 0 ? 'var(--ds-ok-text)' : 'var(--ds-err-text)',
                    }}
                  >
                    {demo.statusLabel}
                  </span>
                </div>
                <div className="space-y-1.5 font-mono text-xs">
                  {demo.plainRows.map((row, idx) => {
                    const shown = idx < visibleCount;
                    const isBadge = row.kind !== 'kv';
                    const tone = isBadge ? badgeColor(row.col1) : null;
                    return (
                      <div
                        key={`${demo.cmd}-${row.col1}-${row.col2}`}
                        className="flex items-center gap-2.5 whitespace-nowrap rounded-md px-1.5 py-1 transition-all duration-150"
                        style={{
                          opacity: shown ? 1 : 0,
                          transform: shown ? 'translateY(0)' : 'translateY(3px)',
                        }}
                      >
                        {tone ? (
                          <span
                            className="inline-flex min-w-[3.2rem] shrink-0 justify-center rounded px-1.5 py-0.5 text-[10px] font-bold"
                            style={{ backgroundColor: tone.bg, color: tone.fg }}
                          >
                            {row.col1}
                          </span>
                        ) : (
                          <span className="min-w-[4.5rem] shrink-0 text-[var(--ds-fg-muted)]">
                            {row.col1}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 text-[var(--ds-fg)]">{row.col2}</span>
                        {row.col3 ? (
                          <span className="shrink-0 tabular-nums text-[var(--ds-fg-subtle)]">
                            {row.col3}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {mode !== 'plain' ? (
              <div className="ds-thin-scroll min-w-0 overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
                <div className="mb-2 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  <span>Agent (JSON)</span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded bg-[var(--ds-elevated)] px-1.5 py-0.5 normal-case text-[var(--ds-fg-muted)]">
                      {demo.schema}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 font-semibold"
                      style={{
                        backgroundColor: demo.exitCode === 0 ? 'var(--ds-ok-wash)' : 'var(--ds-err-wash)',
                        color: demo.exitCode === 0 ? 'var(--ds-ok-text)' : 'var(--ds-err-text)',
                      }}
                    >
                      exit {demo.exitCode}
                    </span>
                  </div>
                </div>
                <pre className="font-mono text-xs leading-relaxed">
                  <code>
                    {jsonLines.map((line, idx) => {
                      const shown = idx < visibleCount;
                      return (
                        <span
                          key={`${demo.cmd}-j-${idx}`}
                          className="block transition-all duration-150"
                          style={{
                            opacity: shown ? 1 : 0,
                            transform: shown ? 'translateY(0)' : 'translateY(2px)',
                          }}
                        >
                          <HighlightedLine text={line} mode="json" />
                        </span>
                      );
                    })}
                  </code>
                </pre>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

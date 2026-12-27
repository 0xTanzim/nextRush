'use client';

import { Radio, Unplug } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HighlightedBlock, HighlightedLine } from './syntax-tokens';
import type { StageCodeLine } from './visual-stage';

const SSE_CHUNKS = [
  'NextRush ',
  'streams ',
  'AI ',
  'tokens ',
  'over ',
  'Web-Standard ',
  'SSE ',
  'with ',
  'clean ',
  'AbortSignal ',
  'cancellation.',
] as const;

const SSE_CODE: readonly StageCodeLine[] = [
  { n: 1, text: "app.get('/api/chat', (ctx) => {" },
  { n: 2, text: "  const resumeFrom = Number(ctx.get('last-event-id') ?? 0);" },
  { n: 3, text: '  return ctx.sse(async (stream) => {' },
  { n: 4, text: '    for await (const tok of model.stream(resumeFrom, { signal: stream.signal })) {' },
  { n: 5, text: '      if (stream.signal.aborted) break;' },
  { n: 6, text: "      await stream.write({ id: tok.id, event: 'token', data: tok });" },
  { n: 7, text: '    }' },
  { n: 8, text: '  });' },
  { n: 9, text: '});' },
] as const;

export function SseStreamVisualizer() {
  const [chunks, setChunks] = useState<string[]>(['NextRush ', 'streams ', 'AI ']);
  const [status, setStatus] = useState<'idle' | 'streaming' | 'aborted' | 'done'>('idle');
  const [cursor, setCursor] = useState(3);
  const timerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const bytes = useMemo(() => new TextEncoder().encode(chunks.join('')).byteLength, [chunks]);

  const cleanup = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const startStream = useCallback(
    (resume: boolean) => {
      cleanup();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let nextIdx = resume ? cursor : 0;
      if (!resume) {
        setChunks([]);
        setCursor(0);
      }
      setStatus('streaming');

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setChunks([...SSE_CHUNKS]);
        setCursor(SSE_CHUNKS.length);
        setStatus('done');
        return;
      }

      timerRef.current = window.setInterval(() => {
        if (ctrl.signal.aborted || nextIdx >= SSE_CHUNKS.length) {
          cleanup();
          if (!ctrl.signal.aborted) setStatus('done');
          return;
        }
        const token = SSE_CHUNKS[nextIdx];
        nextIdx += 1;
        setChunks((prev) => [...prev, token]);
        setCursor(nextIdx);
        if (nextIdx >= SSE_CHUNKS.length) {
          cleanup();
          setStatus('done');
        }
      }, 240);
    },
    [cleanup, cursor],
  );

  const disconnect = useCallback(() => {
    abortRef.current?.abort();
    cleanup();
    setStatus('aborted');
  }, [cleanup]);

  const wirePreview = chunks.length
    ? chunks
        .slice(-2)
        .map(
          (c, i) =>
            `id: ${chunks.length - Math.min(2, chunks.length) + i + 1}\nevent: token\ndata: ${JSON.stringify({ text: c })}`,
        )
        .join('\n\n')
    : ': waiting for stream';

  const activeLines =
    status === 'aborted'
      ? [5]
      : status === 'streaming'
        ? [4, 6]
        : status === 'done'
          ? [6, 8]
          : [2, 3];

  return (
    <div className="not-prose my-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          SSE streams chunks over one HTTP response, cancels upstream work on AbortSignal, and resumes from Last-Event-ID.
        </p>
        <span className="shrink-0 rounded-full border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-bun-text)]">
          Web-Standard · SSE
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => startStream(false)}
            className="ds-focus ds-btn-primary inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold"
          >
            <Radio className="size-3.5" aria-hidden="true" />
            {status === 'streaming' ? 'Restart stream' : 'Start SSE stream'}
          </button>
          <button
            type="button"
            disabled={status !== 'streaming'}
            onClick={disconnect}
            className="ds-focus inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
            style={{
              borderColor: 'var(--ds-err-border)',
              backgroundColor: 'var(--ds-err-wash)',
              color: 'var(--ds-err-text)',
            }}
          >
            <Unplug className="size-3.5" aria-hidden="true" />
            Disconnect client
          </button>
          {status === 'aborted' && cursor < SSE_CHUNKS.length ? (
            <button
              type="button"
              onClick={() => startStream(true)}
              className="ds-focus inline-flex h-9 cursor-pointer items-center rounded-lg border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-3 font-mono text-xs font-semibold text-[var(--ds-bun-text)]"
            >
              Resume (Last-Event-ID: {cursor})
            </button>
          ) : null}
        </div>
        <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
          <span
            className="rounded-md px-2 py-0.5 font-semibold"
            style={{
              backgroundColor:
                status === 'aborted'
                  ? 'var(--ds-err-wash)'
                  : status === 'streaming'
                    ? 'var(--ds-bun-wash)'
                    : 'var(--ds-ok-wash)',
              color:
                status === 'aborted'
                  ? 'var(--ds-err-text)'
                  : status === 'streaming'
                    ? 'var(--ds-bun-text)'
                    : 'var(--ds-ok-text)',
            }}
          >
            {status === 'aborted'
              ? 'ABORTED · leaks: 0'
              : status === 'streaming'
                ? 'STREAMING'
                : status === 'done'
                  ? 'COMPLETE'
                  : 'READY'}
          </span>
          <span className="text-[var(--ds-fg-muted)]">
            {chunks.length}/{SSE_CHUNKS.length} chunks · {bytes} B
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3.5">
        <div className="grid min-w-0 gap-3.5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.85fr)]">
          <div
            className="flex min-w-0 flex-col gap-3 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)] p-3.5"
            style={{ boxShadow: 'var(--ds-inner-well)' }}
          >
            <div>
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                <span>Chunk frames</span>
                <span>AbortSignal: {status === 'aborted' ? 'aborted' : 'active'}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SSE_CHUNKS.map((tok, i) => {
                  const sent = i < chunks.length;
                  const head = i === chunks.length - 1 && status === 'streaming';
                  return (
                    <span
                      key={`tok-${i}`}
                      className="rounded-md border px-2 py-1 font-mono text-[11px] transition-all duration-200"
                      style={{
                        borderColor: head
                          ? 'var(--ds-bun)'
                          : sent
                            ? 'var(--ds-ok-border)'
                            : 'var(--ds-line-subtle)',
                        backgroundColor: head
                          ? 'var(--ds-bun-wash)'
                          : sent
                            ? 'var(--ds-ok-wash)'
                            : 'var(--ds-card)',
                        color: head
                          ? 'var(--ds-bun-text)'
                          : sent
                            ? 'var(--ds-ok-text)'
                            : 'var(--ds-fg-subtle)',
                        opacity: sent ? 1 : 0.45,
                      }}
                    >
                      #{i + 1} {tok.trim()}
                    </span>
                  );
                })}
              </div>
            </div>

            <div
              className="min-w-0 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3"
              aria-live="polite"
            >
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                Client output
              </div>
              <p className="min-h-[2.75rem] text-sm leading-relaxed text-[var(--ds-fg)]">
                {chunks.join('')}
                {status === 'streaming' ? (
                  <span
                    className="ml-1 inline-block size-2 rounded-full bg-[var(--ds-bun)] align-middle"
                    aria-hidden="true"
                  />
                ) : null}
              </p>
            </div>
          </div>

          <div
            className="min-w-0 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-elevated)] p-3"
            style={{ boxShadow: 'var(--ds-shadow-l2)' }}
          >
            <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              SSE wire frames
            </div>
            <pre className="ds-thin-scroll overflow-x-auto rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--ds-fg)]">
              <code>
                <HighlightedBlock code={wirePreview} />
              </code>
            </pre>
          </div>
        </div>

        <div
          className="min-w-0 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
          style={{ boxShadow: 'var(--ds-inner-well)' }}
        >
          <div className="flex items-center justify-between border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-1.5 font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
            <span>src/routes/chat.ts</span>
            <span>Synced source</span>
          </div>
          <div className="ds-thin-scroll max-w-full overflow-x-auto py-1.5 font-mono text-[11.5px] leading-6">
            {SSE_CODE.map((line) => {
              const active = activeLines.includes(line.n);
              return (
                <div
                  key={`sse-${line.n}`}
                  className={`flex min-w-max items-center gap-2 px-3 transition-colors ${active ? 'ds-code-line-active' : ''}`}
                >
                  <span className="w-4 shrink-0 select-none text-right text-[10px] tabular-nums text-[var(--ds-fg-subtle)]">
                    {line.n}
                  </span>
                  <code className="whitespace-pre pr-3">
                    <HighlightedLine text={line.text} />
                  </code>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3 py-2 text-xs">
        <span className="text-[var(--ds-fg-secondary)]">
          <strong className="mr-1.5 font-mono text-[10.5px] uppercase tracking-wider text-[var(--ds-fg)]">
            Invariant.
          </strong>
          Client disconnect aborts stream.signal immediately so upstream loops exit with zero leaked timers.
        </span>
      </div>
    </div>
  );
}

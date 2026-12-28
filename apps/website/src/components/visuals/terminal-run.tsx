'use client';

import { Check, ChevronDown, Copy, Terminal } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

export interface TerminalSampleOutput {
  readonly label: string;
  readonly status?: string;
  readonly statusTone?: 'ok' | 'warn' | 'err' | 'info';
  readonly request?: string;
  readonly log?: string;
  readonly json?: string;
}

export interface TerminalRunProps {
  readonly command: string;
  readonly note?: string;
  readonly defaultOpen?: boolean;
  readonly outputs?: readonly TerminalSampleOutput[];
}

function statusColors(tone: TerminalSampleOutput['statusTone'] = 'ok') {
  switch (tone) {
    case 'err':
      return {
        bg: 'color-mix(in srgb, var(--ds-term-err) 16%, transparent)',
        bd: 'color-mix(in srgb, var(--ds-term-err) 38%, transparent)',
        fg: 'var(--ds-term-err)',
      };
    case 'warn':
      return {
        bg: 'color-mix(in srgb, var(--ds-term-warn) 16%, transparent)',
        bd: 'color-mix(in srgb, var(--ds-term-warn) 38%, transparent)',
        fg: 'var(--ds-term-warn)',
      };
    case 'info':
      return {
        bg: 'color-mix(in srgb, var(--ds-term-cmd) 16%, transparent)',
        bd: 'color-mix(in srgb, var(--ds-term-cmd) 38%, transparent)',
        fg: 'var(--ds-term-cmd)',
      };
    default:
      return {
        bg: 'color-mix(in srgb, var(--ds-term-ok) 16%, transparent)',
        bd: 'color-mix(in srgb, var(--ds-term-ok) 38%, transparent)',
        fg: 'var(--ds-term-ok)',
      };
  }
}

function renderShellCommand(cmd: string): ReactNode {
  const parts = cmd.split(/(\s+)/);
  let seenBinary = false;
  return parts.map((part, i) => {
    if (!part || /^\s+$/.test(part)) return <span key={i}>{part}</span>;
    if (!seenBinary) {
      seenBinary = true;
      return (
        <span key={i} className="font-semibold" style={{ color: 'var(--ds-term-cmd)' }}>
          {part}
        </span>
      );
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <span key={i} style={{ color: 'var(--ds-term-url)', textDecoration: 'underline', textDecorationColor: 'color-mix(in srgb, var(--ds-term-url) 40%, transparent)', textUnderlineOffset: '2px' }}>
          {part}
        </span>
      );
    }
    if (/^--?[a-zA-Z-]+$/.test(part)) {
      return (
        <span key={i} style={{ color: 'var(--ds-term-flag)' }}>
          {part}
        </span>
      );
    }
    if (/^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)$/.test(part)) {
      return (
        <span key={i} className="font-bold" style={{ color: 'var(--ds-term-method)' }}>
          {part}
        </span>
      );
    }
    return (
      <span key={i} style={{ color: 'var(--ds-term-fg)' }}>
        {part}
      </span>
    );
  });
}

function renderLogLine(log: string): ReactNode {
  const tokenRe =
    /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|(\/[a-zA-Z0-9._/:<>-]+)|\b(2\d\d|3\d\d)\b|\b(4\d\d|5\d\d)\b|(\d+(?:\.\d+)?ms)|(\([^)]+\))/g;
  const out: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  while ((match = tokenRe.exec(log)) !== null) {
    if (match.index > last) {
      out.push(
        <span key={`t-${k++}`} style={{ color: 'var(--ds-term-muted)' }}>
          {log.slice(last, match.index)}
        </span>,
      );
    }
    const [full, method, path, okCode, errCode, latency, paren] = match;
    const color = method
      ? 'var(--ds-term-method)'
      : path
        ? 'var(--ds-term-url)'
        : okCode
          ? 'var(--ds-term-ok)'
          : errCode
            ? 'var(--ds-term-err)'
            : latency
              ? 'var(--ds-term-warn)'
              : paren
                ? 'var(--ds-term-muted)'
                : 'var(--ds-term-fg)';
    out.push(
      <span
        key={`m-${k++}`}
        className={method || okCode || errCode ? 'font-semibold' : undefined}
        style={{ color }}
      >
        {full}
      </span>,
    );
    last = match.index + full.length;
  }
  if (last < log.length) {
    out.push(
      <span key={`e-${k++}`} style={{ color: 'var(--ds-term-muted)' }}>
        {log.slice(last)}
      </span>,
    );
  }
  return out;
}

function renderJsonLine(line: string): ReactNode {
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|(\b(?:true|false|null)\b)|(-?\b\d+(?:\.\d+)?\b)|([{}[\],:])/g;
  const out: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  while ((match = re.exec(line)) !== null) {
    if (match.index > last) {
      out.push(<span key={`p-${k++}`}>{line.slice(last, match.index)}</span>);
    }
    const [full, str, colon, boolNull, num, punct] = match;
    if (str && colon) {
      out.push(
        <span key={`k-${k++}`} style={{ color: 'var(--ds-term-key)' }}>
          {str}
        </span>,
      );
      out.push(
        <span key={`c-${k++}`} style={{ color: 'var(--ds-term-muted)' }}>
          {colon}
        </span>,
      );
    } else if (str) {
      out.push(
        <span key={`s-${k++}`} style={{ color: 'var(--ds-term-str)' }}>
          {str}
        </span>,
      );
    } else if (boolNull) {
      out.push(
        <span key={`b-${k++}`} className="font-semibold" style={{ color: 'var(--ds-term-kw)' }}>
          {boolNull}
        </span>,
      );
    } else if (num) {
      out.push(
        <span key={`n-${k++}`} style={{ color: 'var(--ds-term-num)' }}>
          {num}
        </span>,
      );
    } else if (punct) {
      out.push(
        <span key={`x-${k++}`} style={{ color: 'var(--ds-term-muted)' }}>
          {punct}
        </span>,
      );
    } else {
      out.push(<span key={`f-${k++}`}>{full}</span>);
    }
    last = match.index + full.length;
  }
  if (last < line.length) {
    out.push(<span key={`e-${k++}`}>{line.slice(last)}</span>);
  }
  return out;
}

export function TerminalRun({
  command,
  note,
  defaultOpen = false,
  outputs = [],
}: TerminalRunProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const copyCommand = useCallback(() => {
    void navigator.clipboard?.writeText(command).catch(() => undefined);
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1500);
  }, [command]);

  const active = outputs[activeIdx] ?? outputs[0];
  const hasOutputs = outputs.length > 0;

  return (
    <div className="not-prose ds-term-shell my-5 overflow-hidden">
      <div
        className="flex flex-wrap items-center justify-between gap-2.5 border-b px-3.5 py-2"
        style={{
          backgroundColor: 'var(--ds-term-bar)',
          borderColor: 'var(--ds-term-line)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2 font-mono text-[11px]">
          <Terminal className="size-3.5 shrink-0" style={{ color: 'var(--ds-term-prompt)' }} aria-hidden="true" />
          <span className="font-semibold" style={{ color: 'var(--ds-term-fg)' }}>
            terminal
          </span>
          <span style={{ color: 'var(--ds-term-muted)' }}>·</span>
          <span className="truncate" style={{ color: 'var(--ds-term-muted)' }}>
            bun
          </span>
        </div>

        <button
          type="button"
          onClick={copyCommand}
          aria-label={`Copy command ${command}`}
          className="ds-focus inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 font-mono text-[11px] font-medium transition-colors"
          style={{
            backgroundColor: 'var(--ds-term-bg)',
            borderColor: 'var(--ds-term-line)',
            color: copied ? 'var(--ds-term-ok)' : 'var(--ds-term-muted)',
          }}
        >
          {copied ? (
            <Check className="size-3" aria-hidden="true" />
          ) : (
            <Copy className="size-3" aria-hidden="true" />
          )}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <div className="ds-thin-scroll overflow-x-auto px-4 py-3 font-mono text-[12.5px] leading-6">
        <span className="mr-2 select-none font-bold" style={{ color: 'var(--ds-term-prompt)' }}>
          ❯
        </span>
        {renderShellCommand(command)}
      </div>

      {hasOutputs ? (
        <details open={defaultOpen || undefined} className="group/term border-t" style={{ borderColor: 'var(--ds-term-line)' }}>
          <summary
            className="ds-focus flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-xs font-medium transition-colors [&::-webkit-details-marker]:hidden"
            style={{
              backgroundColor: 'var(--ds-term-bar)',
              color: 'var(--ds-term-muted)',
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.06em]"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--ds-term-prompt) 16%, transparent)',
                  color: 'var(--ds-term-prompt)',
                }}
              >
                Output
              </span>
              {note ? (
                <span className="truncate text-[12px]" style={{ color: 'var(--ds-term-fg)' }}>
                  {note}
                </span>
              ) : null}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px]" style={{ color: 'var(--ds-term-muted)' }}>
              <span className="group-open/term:hidden">Show JSON</span>
              <span className="hidden group-open/term:inline">Hide</span>
              <ChevronDown
                className="size-3.5 transition-transform duration-150 group-open/term:rotate-180"
                aria-hidden="true"
              />
            </span>
          </summary>

          <div
            className="ds-mistake-body space-y-3 border-t px-4 py-3.5"
            style={{
              backgroundColor: 'var(--ds-term-well)',
              borderColor: 'var(--ds-term-line)',
            }}
          >
            {outputs.length > 1 ? (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Sample terminal outputs">
                {outputs.map((item, idx) => {
                  const selected = idx === activeIdx;
                  const colors = statusColors(item.statusTone);
                  return (
                    <button
                      key={item.label}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveIdx(idx)}
                      className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] font-medium transition-colors"
                      style={{
                        borderColor: selected ? colors.bd : 'var(--ds-term-line)',
                        backgroundColor: selected ? colors.bg : 'var(--ds-term-bg)',
                        color: selected ? colors.fg : 'var(--ds-term-muted)',
                      }}
                    >
                      {item.status ? (
                        <span className="font-bold tabular-nums">{item.status}</span>
                      ) : null}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {active ? (
              <div className="space-y-2.5 font-mono text-[12px] leading-6">
                {active.request || active.status ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {active.request ? (
                      <div className="ds-thin-scroll overflow-x-auto whitespace-pre">
                        <span className="mr-2 select-none font-bold" style={{ color: 'var(--ds-term-prompt)' }}>
                          ❯
                        </span>
                        {renderShellCommand(active.request)}
                      </div>
                    ) : (
                      <span />
                    )}
                    {active.status ? (
                      <span
                        className="rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-bold tabular-nums"
                        style={{
                          backgroundColor: statusColors(active.statusTone).bg,
                          borderColor: statusColors(active.statusTone).bd,
                          color: statusColors(active.statusTone).fg,
                        }}
                      >
                        {active.status}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {active.log ? (
                  <div
                    className="ds-thin-scroll overflow-x-auto rounded-lg border px-3 py-2 text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--ds-term-bg)',
                      borderColor: 'var(--ds-term-line)',
                    }}
                  >
                    {renderLogLine(active.log)}
                  </div>
                ) : null}

                {active.json ? (
                  <pre
                    className="ds-thin-scroll m-0 overflow-x-auto rounded-lg border px-3.5 py-2.5 text-[12px] leading-6"
                    style={{
                      backgroundColor: 'var(--ds-term-bg)',
                      borderColor: 'var(--ds-term-line)',
                    }}
                  >
                    <code>
                      {active.json
                        .trim()
                        .split('\n')
                        .map((line, i) => (
                          <div key={`json-${i}`}>{renderJsonLine(line)}</div>
                        ))}
                    </code>
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        </details>
      ) : note ? (
        <div
          className="border-t px-4 py-2 text-[12px]"
          style={{
            backgroundColor: 'var(--ds-term-bar)',
            borderColor: 'var(--ds-term-line)',
            color: 'var(--ds-term-muted)',
          }}
        >
          {note}
        </div>
      ) : null}
    </div>
  );
}

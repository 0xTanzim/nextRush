'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

type PmId = 'bun' | 'pnpm' | 'npm' | 'yarn';
type InstallMode = 'add' | 'create';

const PM_ORDER: readonly PmId[] = ['bun', 'pnpm', 'npm', 'yarn'] as const;

export function InstallPill({
  pkg = 'nextrush',
  defaultMode = 'add',
}: {
  readonly pkg?: string;
  readonly defaultMode?: InstallMode;
}) {
  const [pm, setPm] = useState<PmId>('bun');
  const [mode, setMode] = useState<InstallMode>(defaultMode);
  const [copied, setCopied] = useState(false);

  const cmd =
    mode === 'create'
      ? pm === 'bun'
        ? 'bun create nextrush@latest'
        : pm === 'pnpm'
          ? 'pnpm create nextrush@latest'
          : pm === 'npm'
            ? 'npm create nextrush@latest'
            : 'yarn create nextrush'
      : pm === 'npm'
        ? `npm install ${pkg}`
        : `${pm} add ${pkg}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="not-prose my-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
      style={{ boxShadow: 'var(--ds-inner-well)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-2.5 py-1.5">
        <fieldset className="m-0 flex flex-wrap gap-1 border-0 p-0">
          <legend className="sr-only">Package manager priority: Bun first</legend>
          {PM_ORDER.map((id) => {
            const active = pm === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setPm(id)}
                className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: active
                    ? id === 'bun'
                      ? 'var(--ds-bun-wash)'
                      : 'var(--ds-elevated)'
                    : 'transparent',
                  color: active
                    ? id === 'bun'
                      ? 'var(--ds-bun-text)'
                      : 'var(--ds-fg)'
                    : 'var(--ds-fg-muted)',
                }}
              >
                {id}
              </button>
            );
          })}
        </fieldset>

        <fieldset className="m-0 flex rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
          <legend className="sr-only">Install or scaffold mode</legend>
          {(['add', 'create'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-medium"
              style={{
                backgroundColor: mode === m ? 'var(--ds-elevated)' : 'transparent',
                color: mode === m ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
              }}
            >
              {m === 'add' ? 'Add' : 'Scaffold'}
            </button>
          ))}
        </fieldset>
      </div>

      <div className="flex items-center justify-between gap-3 px-4 py-3.5 font-mono text-sm">
        <code className="ds-thin-scroll overflow-x-auto whitespace-nowrap text-[var(--ds-fg)]">
          <span className="mr-2 select-none text-[var(--ds-bun-text)]">$</span>
          {cmd}
        </code>
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${cmd}`}
          className="ds-focus inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs font-medium text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
        >
          {copied ? (
            <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

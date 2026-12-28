'use client';

import { Check, Copy } from 'lucide-react';
import { type ComponentType, type SVGProps, useState } from 'react';
import {
  BunIcon,
  NpmIcon,
  PnpmIcon,
  YarnIcon,
} from '@/components/icons/package-manager-icons';

type PmId = 'bun' | 'pnpm' | 'npm' | 'yarn';
type InstallMode = 'add' | 'create';

const PM_ORDER: readonly PmId[] = ['bun', 'pnpm', 'npm', 'yarn'] as const;

const PM_ICONS: Readonly<Record<PmId, ComponentType<SVGProps<SVGSVGElement>>>> = {
  bun: BunIcon,
  pnpm: PnpmIcon,
  npm: NpmIcon,
  yarn: YarnIcon,
};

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

  const subcmd = mode === 'create' ? 'create' : pm === 'npm' ? 'install' : 'add';
  const target =
    mode === 'create'
      ? pm === 'yarn'
        ? 'nextrush'
        : 'nextrush@latest'
      : pkg;
  const cmd = `${pm} ${subcmd} ${target}`;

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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-2.5 py-2">
        <fieldset className="m-0 flex flex-wrap gap-1 border-0 p-0">
          <legend className="sr-only">Package manager priority: Bun first</legend>
          {PM_ORDER.map((id) => {
            const active = pm === id;
            const isBun = id === 'bun';
            const Icon = PM_ICONS[id];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setPm(id)}
                className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 font-mono text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: active
                    ? isBun
                      ? 'var(--ds-bun-wash)'
                      : 'var(--ds-card)'
                    : 'transparent',
                  borderColor: active
                    ? isBun
                      ? 'var(--ds-bun-border)'
                      : 'var(--ds-line)'
                    : 'transparent',
                  color: active
                    ? isBun
                      ? 'var(--ds-bun-text)'
                      : 'var(--ds-fg)'
                    : 'var(--ds-fg-muted)',
                  boxShadow: active ? '0 1px 2px rgba(0, 0, 0, 0.05)' : 'none',
                }}
              >
                <Icon
                  className={
                    active
                      ? 'size-3.5 shrink-0'
                      : 'size-3.5 shrink-0 opacity-75'
                  }
                  aria-hidden="true"
                />
                {id}
              </button>
            );
          })}
        </fieldset>

        <fieldset className="m-0 flex gap-0.5 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-0.5">
          <legend className="sr-only">Install or scaffold mode</legend>
          {(['add', 'create'] as const).map((m) => {
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                aria-pressed={active}
                onClick={() => setMode(m)}
                className="ds-focus min-h-6 cursor-pointer rounded-md border px-2.5 font-mono text-[11px] font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--ds-card)' : 'transparent',
                  borderColor: active ? 'var(--ds-line)' : 'transparent',
                  color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                  boxShadow: active ? '0 1px 2px rgba(0, 0, 0, 0.06)' : 'none',
                }}
              >
                {m === 'add' ? 'Add' : 'Scaffold'}
              </button>
            );
          })}
        </fieldset>
      </div>

      <div className="flex items-center justify-between gap-3 px-4 py-3.5 font-mono">
        <code className="ds-thin-scroll overflow-x-auto whitespace-nowrap text-[0.875rem] leading-6 text-[var(--ds-fg)]">
          <span className="mr-2 select-none font-semibold text-[var(--ds-bun-text)]">$</span>
          <span
            className="font-semibold"
            style={{ color: pm === 'bun' ? 'var(--ds-bun-text)' : 'var(--ds-syn-fn)' }}
          >
            {pm}
          </span>
          <span className="mx-1.5 font-medium" style={{ color: 'var(--ds-syn-kw)' }}>
            {subcmd}
          </span>
          <span style={{ color: 'var(--ds-syn-str)' }}>{target}</span>
        </code>
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${cmd}`}
          className="ds-focus inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors"
          style={{
            backgroundColor: copied ? 'var(--ds-ok-wash)' : 'var(--ds-card)',
            borderColor: copied ? 'var(--ds-ok-border)' : 'var(--ds-line)',
            color: copied ? 'var(--ds-ok-text)' : 'var(--ds-fg)',
          }}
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

'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import {
  BunIcon,
  DenoIcon,
  NpmIcon,
  PnpmIcon,
  YarnIcon,
} from '../icons/package-manager-icons';

interface PackageInstallProps {
  packages: string[];
  dev?: string[];
}

const packageManagers = [
  { name: 'pnpm', icon: PnpmIcon, install: 'pnpm add', devFlag: '-D' },
  { name: 'bun', icon: BunIcon, install: 'bun add', devFlag: '-d' },
  { name: 'npm', icon: NpmIcon, install: 'npm install', devFlag: '--save-dev' },
  { name: 'yarn', icon: YarnIcon, install: 'yarn add', devFlag: '-D' },
  { name: 'deno', icon: DenoIcon, install: 'deno add', devFlag: '--dev' },
] as const;

type PackageManager = (typeof packageManagers)[number]['name'];

export function PackageInstall({ packages, dev = [] }: PackageInstallProps) {
  const [activeTab, setActiveTab] = useState<PackageManager>('pnpm');
  const [copied, setCopied] = useState(false);

  const pm = packageManagers.find((p) => p.name === activeTab)!;

  const mainCommand = packages.length > 0 ? `${pm.install} ${packages.join(' ')}` : '';
  const devCommand = dev.length > 0 ? `${pm.install} ${pm.devFlag} ${dev.join(' ')}` : '';

  const fullCommand = [mainCommand, devCommand].filter(Boolean).join('\n');

  const onTabKeyDown = (e: React.KeyboardEvent) => {
    const names = packageManagers.map((p) => p.name);
    const idx = names.indexOf(activeTab);
    let next: PackageManager | undefined;
    if (e.key === 'ArrowRight') next = names[(idx + 1) % names.length];
    else if (e.key === 'ArrowLeft') next = names[(idx - 1 + names.length) % names.length];
    else if (e.key === 'Home') next = names[0];
    else if (e.key === 'End') next = names[names.length - 1];
    if (next) {
      e.preventDefault();
      setActiveTab(next);
      e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[names.indexOf(next)]?.focus();
    }
  };

  const copyCommand = async () => {
    await navigator.clipboard.writeText(fullCommand);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="not-prose my-6 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]"
      style={{ boxShadow: 'var(--ds-shadow-l2)' }}
    >
      <div
        role="tablist"
        aria-label="Package manager"
        tabIndex={-1}
        onKeyDown={onTabKeyDown}
        className="flex gap-1 overflow-x-auto border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-2.5 py-2"
      >
        {packageManagers.map((p) => {
          const Icon = p.icon;
          const active = activeTab === p.name;
          return (
            <button
              type="button"
              role="tab"
              id={`tab-${p.name}`}
              aria-controls="package-install-panel"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              key={p.name}
              onClick={() => setActiveTab(p.name)}
              className={`ds-focus flex flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] shadow-[var(--ds-shadow-l2)]'
                  : 'border-transparent text-[var(--ds-fg-muted)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]'
              }`}
            >
              <Icon className="size-4 shrink-0 text-current" aria-hidden />
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id="package-install-panel" aria-labelledby={`tab-${activeTab}`} className="relative px-4 py-3.5 pr-14">
        <pre className="m-0 overflow-x-auto font-mono text-[13px] leading-relaxed">
          {mainCommand && (
            <div>
              <span className="select-none text-[var(--ds-ok-text)]">$ </span>
              <span className="text-[var(--ds-fg)]">{mainCommand}</span>
            </div>
          )}
          {devCommand && (
            <div className="mt-1">
              <span className="select-none text-[var(--ds-ok-text)]">$ </span>
              <span className="text-[var(--ds-fg)]">{devCommand}</span>
            </div>
          )}
        </pre>

        <button
          type="button"
          onClick={copyCommand}
          className="ds-focus absolute top-3 right-3 inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)] transition-colors hover:border-[var(--ds-line)] hover:text-[var(--ds-fg)]"
          aria-label="Copy command"
        >
          {copied ? (
            <Check className="size-3.5 text-[var(--ds-ok-text)]" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </button>
      </div>
    </div>
  );
}

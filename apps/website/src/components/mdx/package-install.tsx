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
    <div className="my-6 overflow-hidden rounded-[0.9rem] border border-[color-mix(in_srgb,var(--neutral-0)_10%,var(--ink-code))] bg-[var(--ink-code)] shadow-[0_18px_40px_-24px_rgba(10,12,15,0.5)]">

      <div role="tablist" aria-label="Package manager" tabIndex={-1} onKeyDown={onTabKeyDown} className="terminal-tabs flex overflow-x-auto gap-1 px-3 pt-3">
        {packageManagers.map((p) => {
          const Icon = p.icon;
          return (
            <button
              role="tab"
              id={`tab-${p.name}`}
              aria-controls="package-install-panel"
              aria-selected={activeTab === p.name}
              tabIndex={activeTab === p.name ? 0 : -1}
              key={p.name}
              onClick={() => setActiveTab(p.name)}
              className={`flex flex-1 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                activeTab === p.name
                  ? 'bg-[color-mix(in_srgb,var(--neutral-0)_10%,transparent)] text-[var(--editor-fg)]'
                  : 'text-[var(--editor-icon)] hover:text-[var(--editor-fg)]'
              }`}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              {p.name}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id="package-install-panel" aria-labelledby={`tab-${activeTab}`} className="relative border-t border-[color-mix(in_srgb,var(--neutral-0)_8%,transparent)] p-4">
        <pre className="font-mono text-sm overflow-x-auto">
          {mainCommand && (
            <div>
              <span className="text-[var(--editor-muted)]">$ </span>
              <span className="text-[var(--editor-accent)]">{mainCommand}</span>
            </div>
          )}
          {devCommand && (
            <div className="mt-1">
              <span className="text-[var(--editor-muted)]">$ </span>
              <span className="text-[var(--editor-accent)]">{devCommand}</span>
            </div>
          )}
        </pre>

        <button
          onClick={copyCommand}
          className="absolute top-4 right-4 p-2 rounded-md transition-colors text-[var(--editor-icon)] hover:bg-[color-mix(in_srgb,var(--neutral-0)_10%,transparent)] hover:text-[var(--neutral-0)]"
          aria-label="Copy command"
        >
          {copied ? (
            <Check className="size-4 text-[var(--hue-success-dark)]" />
          ) : (
            <Copy className="size-4" />
          )}
        </button>
      </div>
    </div>
  );
}

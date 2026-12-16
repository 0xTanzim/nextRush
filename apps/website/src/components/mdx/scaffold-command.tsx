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

interface ScaffoldCommandProps {

  commands: Partial<Record<'pnpm' | 'bun' | 'npm' | 'yarn' | 'deno', string>>;
}

const packageManagers = [
  { name: 'pnpm', icon: PnpmIcon },
  { name: 'bun', icon: BunIcon },
  { name: 'npm', icon: NpmIcon },
  { name: 'yarn', icon: YarnIcon },
  { name: 'deno', icon: DenoIcon },
] as const;

type PackageManager = (typeof packageManagers)[number]['name'];

export function ScaffoldCommand({ commands }: ScaffoldCommandProps) {
  const [activeTab, setActiveTab] = useState<PackageManager>('pnpm');
  const [copied, setCopied] = useState(false);

  const command = commands[activeTab] ?? '';

  const onTabKeyDown = (e: React.KeyboardEvent) => {
    const enabled = packageManagers.filter((p) => p.name in commands).map((p) => p.name);
    const idx = enabled.indexOf(activeTab);
    let next: PackageManager | undefined;
    if (e.key === 'ArrowRight') next = enabled[(idx + 1) % enabled.length];
    else if (e.key === 'ArrowLeft') next = enabled[(idx - 1 + enabled.length) % enabled.length];
    else if (e.key === 'Home') next = enabled[0];
    else if (e.key === 'End') next = enabled[enabled.length - 1];
    if (next) {
      e.preventDefault();
      setActiveTab(next);
      const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
      tabs.find((t) => t.getAttribute('data-manager') === next)?.focus();
    }
  };

  const copyCommand = async () => {
    if (!command) return;
    await navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="my-6 overflow-hidden rounded-[0.9rem] border border-[color-mix(in_srgb,var(--neutral-0)_10%,var(--ink-code))] bg-[var(--ink-code)] shadow-[0_18px_40px_-24px_rgba(10,12,15,0.5)]">

      <div role="tablist" aria-label="Package manager" tabIndex={-1} onKeyDown={onTabKeyDown} className="terminal-tabs flex overflow-x-auto gap-1 px-3 pt-3">
        {packageManagers.map((p) => {
          const Icon = p.icon;
          const hasCommand = p.name in commands;
          return (
            <button
              role="tab"
              id={`tab-${p.name}`}
              aria-controls="scaffold-panel"
              aria-selected={activeTab === p.name}
              tabIndex={activeTab === p.name ? 0 : -1}
              data-manager={p.name}
              key={p.name}
              onClick={() => hasCommand && setActiveTab(p.name)}
              disabled={!hasCommand}
              className={`flex flex-1 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                !hasCommand
                  ? 'opacity-60 cursor-not-allowed'
                  : activeTab === p.name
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

      <div role="tabpanel" id="scaffold-panel" aria-labelledby={`tab-${activeTab}`} className="relative border-t border-[color-mix(in_srgb,var(--neutral-0)_8%,transparent)] p-4">
        <pre className="font-mono text-sm overflow-x-auto">
          <span className="text-[var(--editor-muted)]">$ </span>
          <span className="text-[var(--editor-accent)]">{command}</span>
        </pre>

        {command && (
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
        )}
      </div>
    </div>
  );
}

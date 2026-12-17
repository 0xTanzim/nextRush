'use client';

import { Check, Copy } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';

const packageManagers = [
  { name: 'pnpm', icon: '/icons/pnpm.svg', create: 'pnpm create nextrush@latest my-api', dev: 'cd my-api && pnpm dev' },
  { name: 'npm', icon: '/icons/npm.svg', create: 'npm create nextrush my-api', dev: 'cd my-api && npm run dev' },
  { name: 'yarn', icon: '/icons/yarn-svgrepo-com.svg', create: 'yarn create nextrush my-api', dev: 'cd my-api && yarn dev' },
  { name: 'bun', icon: '/icons/bun.svg', create: 'bun create nextrush my-api', dev: 'cd my-api && bun dev' },
] as const;

const scaffoldOutput = [
  ['src/app.ts', 'Middleware order and routers wired explicitly'],
  ['src/routes/', '/health and /todos example endpoints'],
  ['src/services/', 'Layered example with unit tests'],
  ['src/config/index.ts', 'Typed env config, port 8080 by default'],
] as const;

export function QuickInstall() {
  const [activeTab, setActiveTab] = useState<(typeof packageManagers)[number]['name']>('pnpm');
  const [copiedStep, setCopiedStep] = useState<number | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const active = packageManagers.find((pm) => pm.name === activeTab) ?? packageManagers[0];

  const copy = async (text: string, step: number, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedStep(step);
      setCopyStatus(`${label} command copied to clipboard`);
      setTimeout(() => {
        setCopiedStep(null);
        setCopyStatus('');
      }, 2000);
    } catch {
      setCopyStatus('Copy failed — select the command and copy manually');
      setTimeout(() => setCopyStatus(''), 3000);
    }
  };

  const verifyCommand = 'curl http://localhost:8080/health';
  const steps = [
    { number: 1, label: 'Create', command: active.create, verify: false },
    { number: 2, label: 'Start', command: active.dev, verify: false },
    { number: 3, label: 'Verify', command: verifyCommand, verify: true },
  ] as const;

  return (
    <section aria-labelledby="install-first-app" className="relative bg-transparent py-14 md:py-16">
      <div className="container mx-auto px-4">
        <div className="mb-8 text-center">
          <h2 id="install-first-app" className="section-accent mb-3 text-3xl font-bold tracking-tight md:text-4xl">
            Install your first app
          </h2>
          <p className="text-base font-medium text-fd-foreground/70 md:text-lg">
            Three steps. One running server.
          </p>
        </div>

        <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="home-card flex h-full flex-col overflow-hidden rounded-2xl bg-[var(--code-bg)] shadow-home">
            {/* eslint-disable-next-line jsx-a11y/prefer-tag-over-role -- toggle-button group: role="group" with a label is the correct pattern; none of the suggested native tags (address/details/fieldset/…) applies outside a form */}
            <div role="group" aria-label="Package manager" className="flex border-b border-[var(--code-border)] bg-[var(--code-bg-header)]">
              {packageManagers.map((pm) => {
                const isActive = activeTab === pm.name;
                return (
                  <button
                    key={pm.name}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setActiveTab(pm.name)}
                    className={`min-h-11 flex-1 px-4 py-3 text-sm font-medium transition-colors ${
                      isActive
                        ? 'border-b-2 border-[var(--brand-link)] bg-[color-mix(in_srgb,var(--brand-link)_6%,transparent)] text-fd-foreground'
                        : 'text-fd-muted-foreground hover:bg-fd-muted/40 hover:text-fd-foreground'
                    }`}
                  >
                    <Image
                      src={pm.icon}
                      alt=""
                      width={16}
                      height={16}
                      className="mr-1.5 inline-block size-4 align-text-bottom"
                      aria-hidden="true"
                    />
                    {pm.name}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 divide-y divide-[var(--code-border)]" aria-live="polite">
              {steps.map((step) => (
                <div key={step.number} className="p-4">
                  <div className="flex items-center gap-3 sm:gap-4">
                    <span
                      className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                        step.verify
                          ? 'bg-[var(--status-success)]/15 text-[var(--status-success-text)]'
                          : 'bg-[var(--brand-link)]/15 text-[var(--brand-link)]'
                      }`}
                    >
                      {step.number}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="mb-0.5 text-xs font-medium uppercase tracking-wide text-fd-muted-foreground">
                        {step.label}
                      </p>
                      <code className="block whitespace-pre-wrap break-words font-mono text-sm text-[var(--code-property)]">
                        <span className="text-fd-muted-foreground">$ </span>
                        {step.command}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => copy(step.command, step.number, step.label)}
                      className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-fd-muted-foreground transition-colors hover:bg-fd-border hover:text-fd-foreground"
                      aria-label={`Copy ${step.label} command`}
                    >
                      {copiedStep === step.number ? (
                        <Check className="size-4 text-[var(--status-success-text)]" aria-hidden="true" />
                      ) : (
                        <Copy className="size-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {step.verify ? (
                    <div className="mt-3 rounded-md bg-[color-mix(in_srgb,var(--status-success)_8%,transparent)] px-3 py-2 font-mono text-xs leading-relaxed sm:ml-11">
                      <span className="mb-1 inline-block whitespace-nowrap rounded bg-[color-mix(in_srgb,var(--status-success)_16%,var(--surface-card))] px-1.5 py-0.5 font-semibold text-[var(--status-success-text)]">
                        200 OK
                      </span>
                      <code className="block text-[var(--code-variable)]">
                        <span className="block">{'{"status":"ok",'}</span>
                        <span className="block">{' "timestamp":"…","uptime":…}'}</span>
                      </code>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 border-t border-[var(--code-border)] bg-[var(--code-bg-header)] px-4 py-2.5 text-xs text-fd-muted-foreground">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--status-success)]" />
              <span>
                Listening on <span className="font-mono text-[var(--code-property)]">http://localhost:8080</span>
              </span>
            </div>
            <span role="status" aria-live="polite" className="sr-only">
              {copyStatus}
            </span>
          </div>

          <aside className="home-card rounded-2xl p-6">
            <p className="mb-1 text-xs font-medium uppercase tracking-[0.1em] text-fd-muted-foreground/70">
              Functional scaffold
            </p>
            <h3 className="mb-4 text-lg font-semibold tracking-tight">What the scaffold creates</h3>
            <ul className="space-y-3.5">
              {scaffoldOutput.map(([path, description]) => (
                <li key={path}>
                  <code className="block font-mono text-sm font-semibold text-[var(--code-property)]">{path}</code>
                  <span className="mt-0.5 block text-sm leading-snug text-fd-muted-foreground">{description}</span>
                </li>
              ))}
            </ul>
            <p className="mt-5 border-t border-fd-border pt-4 text-sm leading-relaxed text-fd-muted-foreground">
              Dependencies are installed for you, and <code className="font-mono text-[var(--code-property)]">nextrush dev</code>{' '}
              reloads on save.
            </p>
            <Link
              href="/docs/getting-started/create-nextrush"
              className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--brand-link)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-page"
            >
              Scaffold reference
              <span aria-hidden="true">&rarr;</span>
            </Link>
          </aside>
        </div>
      </div>
    </section>
  );
}

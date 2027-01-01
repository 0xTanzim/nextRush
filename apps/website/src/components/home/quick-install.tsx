'use client';

import { Check, Copy, FileCode2, Folder } from 'lucide-react';
import Link from 'next/link';
import { type ComponentType, type SVGProps, useEffect, useRef, useState } from 'react';
import { BunIcon, NpmIcon, PnpmIcon, YarnIcon } from '@/components/icons/package-manager-icons';

type PackageManagerId = 'bun' | 'pnpm' | 'npm' | 'yarn';
type StyleId = 'functional' | 'class-based' | 'full';

interface PackageManagerConfig {
  readonly name: PackageManagerId;
  readonly Icon: ComponentType<SVGProps<SVGSVGElement>>;
  readonly createBase: string;
  readonly createSub: string;
  readonly createTarget: string;
  readonly dev: string;
  readonly devSub: string;
  readonly devArg?: string;
}

const packageManagers: readonly PackageManagerConfig[] = [
  {
    name: 'bun',
    Icon: BunIcon,
    createBase: 'bun create nextrush my-api',
    createSub: 'create',
    createTarget: 'nextrush my-api',
    dev: 'cd my-api && bun run dev',
    devSub: 'run',
    devArg: 'dev',
  },
  {
    name: 'pnpm',
    Icon: PnpmIcon,
    createBase: 'pnpm create nextrush@latest my-api',
    createSub: 'create',
    createTarget: 'nextrush@latest my-api',
    dev: 'cd my-api && pnpm dev',
    devSub: 'dev',
  },
  {
    name: 'npm',
    Icon: NpmIcon,
    createBase: 'npm create nextrush my-api',
    createSub: 'create',
    createTarget: 'nextrush my-api',
    dev: 'cd my-api && npm run dev',
    devSub: 'run',
    devArg: 'dev',
  },
  {
    name: 'yarn',
    Icon: YarnIcon,
    createBase: 'yarn create nextrush my-api',
    createSub: 'create',
    createTarget: 'nextrush my-api',
    dev: 'cd my-api && yarn dev',
    devSub: 'dev',
  },
] as const;

interface ScaffoldFile {
  readonly path: string;
  readonly kind: 'file' | 'folder';
  readonly description: string;
}

const STYLE_CONFIG: Record<
  StyleId,
  {
    readonly label: string;
    readonly eyebrow: string;
    readonly flag: string;
    readonly files: readonly ScaffoldFile[];
    readonly note: string;
  }
> = {
  functional: {
    label: 'Functional',
    eyebrow: 'Functional starter',
    flag: '',
    files: [
      { path: 'src/app.ts', kind: 'file', description: 'App graph, middleware order, and routers' },
      { path: 'src/index.ts', kind: 'file', description: 'Server boot entrypoint (kept test-safe)' },
      { path: 'src/routes/', kind: 'folder', description: '/health and /todos route modules' },
      { path: 'src/services/', kind: 'folder', description: 'Business logic with unit tests' },
      { path: 'src/config/index.ts', kind: 'file', description: 'Typed env config, port 8080 default' },
    ],
    note: 'Zero decorators and zero DI container. Ideal for minimal APIs and edge workers.',
  },
  'class-based': {
    label: 'Class/DI',
    eyebrow: 'Class-based starter',
    flag: '--style class-based',
    files: [
      { path: 'src/app.ts', kind: 'file', description: 'Registers AppModule onto createApp()' },
      { path: 'src/app.module.ts', kind: 'file', description: 'Root @Module with explicit imports' },
      { path: 'src/modules/health/', kind: 'folder', description: 'Health module, controller, and service' },
      { path: 'src/modules/todos/', kind: 'folder', description: 'CRUD module with controller & service tests' },
      { path: 'src/config/index.ts', kind: 'file', description: 'Typed env config, port 8080 default' },
    ],
    note: 'Uses static readonly inject tokens with zero reflect-metadata required.',
  },
  full: {
    label: 'Full',
    eyebrow: 'Full starter (both tracks)',
    flag: '--style full',
    files: [
      { path: 'src/app.ts', kind: 'file', description: 'Mounts functional /health and AppModule' },
      { path: 'src/app.module.ts', kind: 'file', description: 'Root @Module importing feature modules' },
      { path: 'src/modules/hello/', kind: 'folder', description: 'Sample class module with unit test' },
      { path: 'src/routes/health.ts', kind: 'file', description: 'Functional /health router' },
      { path: 'src/config/index.ts', kind: 'file', description: 'Typed env config, port 8080 default' },
    ],
    note: 'Combines modular @Module features with a lightweight functional /health router.',
  },
};

const verifyCommand = 'curl http://localhost:8080/health';

export function QuickInstall() {
  const [activeTab, setActiveTab] = useState<PackageManagerId>('bun');
  const [style, setStyle] = useState<StyleId>('functional');
  const [productionPreset, setProductionPreset] = useState(false);
  const [copiedStep, setCopiedStep] = useState<number | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active = packageManagers.find((pm) => pm.name === activeTab) ?? packageManagers[0];
  const styleInfo = STYLE_CONFIG[style];
  const isBun = active.name === 'bun';
  const binaryColor = isBun ? 'var(--ds-bun-text)' : 'var(--ds-syn-fn)';

  const flags = [
    styleInfo.flag,
    productionPreset ? '--preset production' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const createCommand = flags ? `${active.createBase} -- ${flags}` : active.createBase;

  useEffect(() => {
    return () => {
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    };
  }, []);

  const resetCopyFeedback = () => {
    if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    setCopiedStep(null);
    setCopyStatus('');
  };

  const copy = async (text: string, step: number, label: string) => {
    if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedStep(step);
      setCopyStatus(`${label} command copied to clipboard`);
      resetTimer.current = setTimeout(() => {
        setCopiedStep(null);
        setCopyStatus('');
      }, 2000);
    } catch {
      setCopiedStep(null);
      setCopyStatus('Copy failed. Select the command and copy it manually.');
      resetTimer.current = setTimeout(() => setCopyStatus(''), 3000);
    }
  };

  const steps = [
    {
      number: 1,
      label: 'Create',
      command: createCommand,
      verify: false,
      node: (
        <>
          <span className="select-none font-semibold text-[var(--ds-bun-text)]">$ </span>
          <span className="font-semibold" style={{ color: binaryColor }}>
            {active.name}
          </span>{' '}
          <span className="font-medium text-[var(--ds-syn-kw)]">{active.createSub}</span>{' '}
          <span className="text-[var(--ds-syn-str)]">{active.createTarget}</span>
          {flags ? (
            <>
              {' '}
              <span className="text-[var(--ds-syn-op)]">--</span>{' '}
              <span className="text-[var(--ds-syn-prop)]">{flags}</span>
            </>
          ) : null}
        </>
      ),
    },
    {
      number: 2,
      label: 'Start',
      command: active.dev,
      verify: false,
      node: (
        <>
          <span className="select-none font-semibold text-[var(--ds-bun-text)]">$ </span>
          <span className="font-semibold text-[var(--ds-syn-fn)]">cd</span>{' '}
          <span className="text-[var(--ds-syn-str)]">my-api</span>{' '}
          <span className="text-[var(--ds-syn-op)]">&amp;&amp;</span>{' '}
          <span className="font-semibold" style={{ color: binaryColor }}>
            {active.name}
          </span>{' '}
          <span className="font-medium text-[var(--ds-syn-kw)]">{active.devSub}</span>
          {active.devArg ? (
            <>
              {' '}
              <span className="font-medium text-[var(--ds-syn-kw)]">{active.devArg}</span>
            </>
          ) : null}
        </>
      ),
    },
    {
      number: 3,
      label: 'Verify',
      command: verifyCommand,
      verify: true,
      node: (
        <>
          <span className="select-none font-semibold text-[var(--ds-bun-text)]">$ </span>
          <span className="font-semibold text-[var(--ds-syn-fn)]">curl</span>{' '}
          <span className="text-[var(--ds-syn-str)]">http://localhost:8080/health</span>
        </>
      ),
    },
  ] as const;

  return (
    <section aria-labelledby="install-first-app" className="relative bg-transparent py-14 md:py-16">
      <div className="container mx-auto px-4">
        <div className="mb-8 text-center">
          <h2
            id="install-first-app"
            className="section-accent mb-3 text-3xl font-bold tracking-tight text-[var(--ds-fg)] md:text-4xl"
          >
            Install your first app
          </h2>
          <p className="text-base font-medium text-[var(--ds-fg-muted)] md:text-lg">
            Pick your package manager and project style, boot the dev server, and check /health.
          </p>
        </div>

        <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-code)] shadow-home">
            <fieldset className="m-0 min-w-0 border-0 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] p-2">
              <legend className="sr-only">Package manager</legend>
              <div className="flex flex-wrap gap-1">
                {packageManagers.map(({ name, Icon }) => {
                  const isActive = activeTab === name;
                  const bunTab = name === 'bun';
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setActiveTab(name);
                        resetCopyFeedback();
                      }}
                      className="ds-focus inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-sm font-semibold transition-colors"
                      style={{
                        backgroundColor: isActive
                          ? bunTab
                            ? 'var(--ds-bun-wash)'
                            : 'var(--ds-card)'
                          : 'transparent',
                        borderColor: isActive
                          ? bunTab
                            ? 'var(--ds-bun-border)'
                            : 'var(--ds-line)'
                          : 'transparent',
                        color: isActive
                          ? bunTab
                            ? 'var(--ds-bun-text)'
                            : 'var(--ds-fg)'
                          : 'var(--ds-fg-muted)',
                      }}
                    >
                      <Icon
                        className={isActive ? 'size-4 shrink-0' : 'size-4 shrink-0 opacity-75'}
                        aria-hidden="true"
                      />
                      {name}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                Style
              </span>
              <div className="inline-flex flex-wrap gap-1" role="group" aria-label="Project style">
                {(['functional', 'class-based', 'full'] as const).map((id) => {
                  const activeStyle = style === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={activeStyle}
                      onClick={() => {
                        setStyle(id);
                        resetCopyFeedback();
                      }}
                      className="ds-focus cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor: activeStyle ? 'var(--ds-card)' : 'transparent',
                        borderColor: activeStyle ? 'var(--ds-line-strong)' : 'var(--ds-line-subtle)',
                        color: activeStyle ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                      }}
                    >
                      {STYLE_CONFIG[id].label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                aria-pressed={productionPreset}
                onClick={() => {
                  setProductionPreset((prev) => !prev);
                  resetCopyFeedback();
                }}
                className="ds-focus ml-auto cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors"
                style={{
                  backgroundColor: productionPreset ? 'var(--ds-ok-wash)' : 'transparent',
                  borderColor: productionPreset ? 'var(--ds-ok-border)' : 'var(--ds-line-subtle)',
                  color: productionPreset ? 'var(--ds-ok-text)' : 'var(--ds-fg-muted)',
                }}
              >
                + production preset
              </button>
            </div>

            <div className="flex-1 divide-y divide-[var(--ds-line-subtle)]" aria-live="polite">
              {steps.map((step) => {
                const isCopied = copiedStep === step.number;
                return (
                  <div key={step.number} className="p-4">
                    <div className="flex items-center gap-3 sm:gap-4">
                      <span
                        className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-semibold ${
                          step.verify
                            ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                            : isBun
                              ? 'border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] text-[var(--ds-bun-text)]'
                              : 'border-[var(--ds-line-strong)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)]'
                        }`}
                      >
                        {step.number}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="mb-0.5 text-xs font-medium uppercase tracking-wide text-[var(--ds-fg-muted)]">
                          {step.label}
                        </p>
                        <code className="block whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-[var(--ds-fg)]">
                          {step.node}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => copy(step.command, step.number, step.label)}
                        className={`ds-focus inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors ${
                          isCopied
                            ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]'
                            : 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]'
                        }`}
                        aria-label={`Copy ${step.label} command`}
                      >
                        {isCopied ? (
                          <Check className="size-4" aria-hidden="true" />
                        ) : (
                          <Copy className="size-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {step.verify ? (
                      <div className="mt-3 overflow-hidden rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] font-mono text-xs leading-relaxed sm:ml-11">
                        <div className="flex items-center gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-1.5">
                          <span className="inline-flex items-center whitespace-nowrap rounded border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ds-ok-text)]">
                            200 OK
                          </span>
                          <span className="text-[11px] text-[var(--ds-fg-muted)]">GET /health</span>
                        </div>
                        <pre className="m-0 overflow-x-auto px-3 py-2.5 text-xs leading-relaxed">
                          <code>
                            <span className="text-[var(--ds-fg-muted)]">{'{'}</span>
                            {'\n  '}
                            <span className="text-[var(--ds-syn-prop)]">&quot;status&quot;</span>
                            <span className="text-[var(--ds-fg-muted)]">: </span>
                            <span className="text-[var(--ds-syn-str)]">&quot;ok&quot;</span>
                            <span className="text-[var(--ds-fg-muted)]">,</span>
                            {'\n  '}
                            <span className="text-[var(--ds-syn-prop)]">&quot;timestamp&quot;</span>
                            <span className="text-[var(--ds-fg-muted)]">: </span>
                            <span className="text-[var(--ds-syn-str)]">&quot;2027-01-01T00:00:00.000Z&quot;</span>
                            <span className="text-[var(--ds-fg-muted)]">,</span>
                            {'\n  '}
                            <span className="text-[var(--ds-syn-prop)]">&quot;uptime&quot;</span>
                            <span className="text-[var(--ds-fg-muted)]">: </span>
                            <span className="text-[var(--ds-syn-num)]">12</span>
                            {'\n'}
                            <span className="text-[var(--ds-fg-muted)]">{'}'}</span>
                          </code>
                        </pre>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5 text-xs text-[var(--ds-fg-muted)]">
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--ds-ok)]" />
                Listening on{' '}
                <span className="font-mono font-medium text-[var(--ds-syn-str)]">http://localhost:8080</span>
              </span>
              {productionPreset ? (
                <span className="font-mono text-[11px] text-[var(--ds-ok-text)]">production preset</span>
              ) : null}
            </div>
            <output aria-live="polite" className="sr-only">
              {copyStatus}
            </output>
          </div>

          <aside className="flex h-full flex-col rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-6 shadow-home">
            <p className="mb-1 text-xs font-semibold uppercase tracking-[0.1em] text-[var(--ds-fg-muted)]">
              {styleInfo.eyebrow}
            </p>
            <h3 className="mb-4 text-lg font-semibold tracking-tight text-[var(--ds-fg)]">
              Generated project files
            </h3>
            <ul className="divide-y divide-[var(--ds-line-subtle)]">
              {styleInfo.files.map((item) => {
                const isFolder = item.kind === 'folder';
                return (
                  <li key={item.path} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                    {isFolder ? (
                      <Folder
                        className="mt-0.5 size-4 shrink-0 text-[var(--ds-bun-text)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <FileCode2
                        className="mt-0.5 size-4 shrink-0 text-[var(--ds-syn-fn)]"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <code className="block font-mono text-sm font-semibold text-[var(--ds-fg)]">
                        {item.path}
                      </code>
                      <span className="mt-0.5 block text-xs leading-snug text-[var(--ds-fg-muted)]">
                        {item.description}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-auto pt-5">
              <p className="border-t border-[var(--ds-line-subtle)] pt-4 text-xs leading-relaxed text-[var(--ds-fg-muted)]">
                {styleInfo.note}{' '}
                {productionPreset
                  ? 'Production preset adds hardened defaults for deployment.'
                  : 'The CLI installs dependencies and configures hot reload.'}
              </p>
              <Link
                href="/docs/getting-started/create-nextrush"
                className="ds-focus mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--ds-link)] underline-offset-4 hover:text-[var(--ds-link-hover)] hover:underline"
              >
                CLI reference
                <span aria-hidden="true">&rarr;</span>
              </Link>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

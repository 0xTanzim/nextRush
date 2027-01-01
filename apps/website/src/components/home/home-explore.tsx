import { ArrowRight, BookOpen, Layers, Rocket } from 'lucide-react';
import Link from 'next/link';
import { DOCS_GETTING_STARTED } from '@/lib/docs-links';

const nextSteps = [
  {
    icon: Rocket,
    title: 'Understand the mental model',
    description: 'See how applications, routers, middleware, and adapters fit together before writing code.',
    points: ['What NextRush is', 'The one request path', 'Install only what you need'],
    href: DOCS_GETTING_STARTED,
    action: 'Read the introduction',
    color: '--brand-link',
  },
  {
    icon: Layers,
    title: 'Explore the architecture',
    description: 'Trace how the framework works internally, from design principles to package boundaries.',
    points: ['Design principles', 'Router and DI internals', 'Package hierarchy'],
    href: '/docs/architecture',
    action: 'Open the architecture',
    color: '--learning-context',
  },
  {
    icon: BookOpen,
    title: 'Start building an application',
    description: 'Follow a complete Task API from an empty folder to a running server, step by step.',
    points: ['Build a Task API', 'Routing, middleware, and context', 'Error handling along the way'],
    href: '/docs/getting-started/quick-start',
    action: 'Build your first API',
    color: '--learning-middleware',
  },
] as const;

const packageGroups = [
  {
    title: 'Core',
    note: 'Required for every application. Start with nextrush.',
    packages: [
      ['nextrush', 'Functional HTTP core'],
      ['@nextrush/core', 'Application and Context'],
    ],
  },
  {
    title: 'Class-based',
    note: 'Opt in when controllers and decorators fit your domain.',
    packages: [
      ['@nextrush/class', 'Controllers, modules, and lifecycle'],
      ['@nextrush/di', 'Dependency injection'],
    ],
  },
  {
    title: 'Identity & Config',
    note: 'Multi-tenant SaaS, auth, and typed configuration.',
    packages: [
      ['@nextrush/auth', 'L1 auth, guards, and policies'],
      ['@nextrush/tenancy', 'Tenant, org, and branch isolation'],
      ['@nextrush/config', 'Typed env and runtime config'],
    ],
  },
  {
    title: 'Tooling & AX',
    note: 'Scaffolding, dev server, OpenAPI, and agent specs.',
    packages: [
      ['create-nextrush', 'Project scaffolding CLI'],
      ['@nextrush/dev', 'Dev server, builds, and generators'],
      ['@nextrush/ax', 'Agent manifests and diagnostics'],
    ],
  },
] as const;

export function HomeExplore() {
  return (
    <>
      <section aria-labelledby="explore-next" className="relative bg-transparent py-16 md:py-20">
        <div className="container mx-auto px-4">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 id="explore-next" className="section-accent mb-3 text-3xl font-bold tracking-tight md:text-4xl">
              Choose your next step
            </h2>
            <p className="text-base font-medium text-fd-foreground/70 md:text-lg">
              Learn the model first, then move into architecture or task-focused documentation.
            </p>
          </div>
          <div className="mx-auto grid max-w-6xl gap-5 md:grid-cols-3">
            {nextSteps.map((step, index) => {
              const Icon = step.icon;
              const isPrimary = index === 0;
              return (
                <Link
                  key={step.title}
                  href={step.href}
                  className={
                    isPrimary
                      ? 'home-card group relative flex flex-col rounded-2xl p-6 ring-1 ring-[var(--brand-link)]/30 shadow-home-selected md:scale-[1.02]'
                      : 'home-card group flex flex-col rounded-2xl p-6'
                  }
                >
                  {isPrimary && (
                    <span className="absolute -top-3 left-6 rounded-full bg-[var(--brand-solid)] px-2.5 py-0.5 text-xs font-semibold text-white">
                      Start here
                    </span>
                  )}
                  <span
                    className="mb-5 inline-flex size-10 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: `color-mix(in srgb, var(${step.color}) 8%, transparent)`,
                      border: `1px solid color-mix(in srgb, var(${step.color}) 12%, transparent)`,
                    }}
                  >
                    <Icon className="size-5" style={{ color: `var(${step.color})` }} aria-hidden="true" />
                  </span>
                  <h3 className="mb-2 text-xl font-semibold">{step.title}</h3>
                  <p className="mb-4 text-fd-muted-foreground">{step.description}</p>
                  <ul className="mb-6 space-y-1.5">
                    {step.points.map((point) => (
                      <li key={point} className="flex items-start gap-2 text-sm text-fd-muted-foreground">
                        <span
                          aria-hidden="true"
                          className="mt-[0.45rem] size-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: `var(${step.color})` }}
                        />
                        {point}
                      </li>
                    ))}
                  </ul>
                  <span
                    className="mt-auto inline-flex items-center gap-1 font-medium"
                    style={{ color: `var(${step.color})` }}
                  >
                    {step.action}
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <section aria-labelledby="packages" className="relative bg-surface-band py-16 md:py-20">
        <div className="container mx-auto px-4">
          <div className="mx-auto mb-8 max-w-6xl text-center lg:mb-10 lg:text-left">
            <h2
              id="packages"
              className="section-accent section-accent-start mb-3 text-3xl font-bold tracking-tight md:text-4xl lg:text-left"
            >
              Small packages. Explicit composition.
            </h2>
            <p className="mx-auto max-w-2xl text-base font-medium text-fd-foreground/70 md:text-lg lg:mx-0">
              Install only what your application needs — start with the core, then add capabilities as your application
              grows.
            </p>
          </div>

          <div className="home-panel mx-auto max-w-6xl overflow-hidden rounded-2xl">
            <div
              className="flex flex-wrap items-center justify-center gap-x-1 gap-y-2 border-b border-[color-mix(in_srgb,var(--brand-link)_8%,var(--border-subtle))] px-4 py-3 sm:justify-start sm:gap-x-0 sm:px-6"
              aria-hidden="true"
            >
              {packageGroups.map((group, index) => (
                <span key={group.title} className="flex items-center text-sm">
                  {index > 0 ? (
                    <span className="mx-2 hidden text-fd-border sm:inline" aria-hidden="true">
                      ·
                    </span>
                  ) : null}
                  <span
                    className={
                      index === 0
                        ? 'font-semibold text-[var(--brand-link)]'
                        : 'font-medium text-fd-muted-foreground'
                    }
                  >
                    {group.title}
                  </span>
                </span>
              ))}
            </div>
            <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-4 lg:gap-5 lg:p-8">
              {packageGroups.map((group, index) => (
                <section
                  key={group.title}
                  className={`home-card flex flex-col rounded-xl p-5 ${index === 0 ? 'ring-1 ring-[var(--brand-link)]/12' : ''}`}
                >
                  <h3 className="mb-1 text-base font-semibold tracking-tight">{group.title}</h3>
                  <p className="mb-4 text-[11px] font-medium uppercase tracking-wider text-fd-muted-foreground/60">
                    {index === 0 ? 'Start here' : index === 3 ? 'Tooling & AX' : 'Optional'}
                  </p>
                  <ul className="space-y-4">
                    {group.packages.map(([name, description]) => (
                      <li key={name}>
                        <a
                          href={`https://www.npmjs.com/package/${name}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
                        >
                          <span className="block font-mono text-sm font-semibold text-[var(--code-property)] group-hover:underline">
                            {name}
                          </span>
                          <span className="mt-1 block text-sm leading-relaxed text-fd-muted-foreground">
                            {description}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 border-t border-fd-border pt-4">
                    {index === 0 ? (
                      <>
                        <code className="block overflow-x-auto font-mono text-xs text-[var(--code-property)]">
                          <span className="text-fd-muted-foreground">$ </span>pnpm add nextrush
                        </code>
                        <p className="mt-1.5 text-xs leading-relaxed text-fd-muted-foreground">
                          Re-exports core, router, errors, and types. Server helpers live on{' '}
                          <code className="font-mono text-[var(--code-property)]">nextrush/node</code>,{' '}
                          <code className="font-mono text-[var(--code-property)]">nextrush/serve</code>, and{' '}
                          <code className="font-mono text-[var(--code-property)]">nextrush/fetch</code>.
                        </p>
                      </>
                    ) : (
                      <p className="text-xs leading-relaxed text-fd-muted-foreground">{group.note}</p>
                    )}
                  </div>
                </section>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[color-mix(in_srgb,var(--brand-link)_6%,var(--border-subtle))] px-5 py-4 text-sm sm:px-6 lg:px-8">
              <Link
                href="/packages"
                className="inline-flex items-center gap-1.5 font-medium text-fd-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
              >
                Browse all 51 packages
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href="/docs/architecture/package-hierarchy"
                className="text-fd-muted-foreground underline-offset-4 transition-colors hover:text-fd-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
              >
                Package hierarchy
              </Link>
              <a
                href="https://www.npmjs.com/~0xtanzim"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-fd-muted-foreground transition-colors hover:text-fd-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fd-ring"
              >
                View on npm
                <ArrowRight className="size-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

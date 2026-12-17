import { ArrowRight, Check, Layers, Package, ShieldCheck, Zap } from 'lucide-react';
import Link from 'next/link';
import { HeroCodeExample } from '@/components/home/hero-code-example';
import { Logo } from '@/components/logo';
import { GitHubIcon } from '@/components/icons/github-icon';
import { DOCS_GETTING_STARTED } from '@/lib/docs-links';

const principles = [
  { icon: Zap, title: 'Explicit', microcopy: 'Declared in your code, no magic' },
  { icon: Layers, title: 'Composable', microcopy: 'Add routers and middleware only as needed' },
  { icon: ShieldCheck, title: 'Predictable', microcopy: 'Trace a request from adapter to response' },
  { icon: Package, title: 'Portable', microcopy: 'Node.js, Bun, Deno, and Edge' },
] as const;

const trustItems = [
  'Zero runtime dependencies',
  'Web-standard APIs',
  'Multi-runtime ready',
  'MIT Licensed',
] as const;

export function Hero() {
  return (
    <section aria-label="Why NextRush" className="relative overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 55% 48% at 18% -5%, color-mix(in srgb, var(--brand-500) 17%, transparent), transparent 62%), radial-gradient(ellipse 48% 44% at 86% 0%, color-mix(in srgb, var(--learning-context) 12%, transparent), transparent 62%)',
        }}
      >
        <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[var(--surface-page)] to-transparent" />
      </div>
      <div className="relative container mx-auto px-4 pt-8 pb-10 md:pt-12 lg:pt-14 lg:pb-12">
        <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,42fr)_minmax(0,58fr)] lg:gap-12">
          <div className="min-w-0">
            <div className="mb-6 inline-flex items-center gap-2 rounded-md border border-fd-border bg-fd-card px-3 py-1 animate-fade-up motion-reduce:animate-none">
              <output className="relative flex size-1.5" aria-label="Live">
                <span className="relative inline-flex size-1.5 rounded-full bg-[var(--success)]" />
              </output>
              <span className="flex items-center gap-2 text-[0.8125rem] text-fd-muted-foreground">
                <span>Node.js 24+</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Bun</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Deno</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Edge</span>
              </span>
            </div>

            <div aria-hidden="true" className="mb-5 flex items-center gap-3 animate-fade-up motion-reduce:animate-none animate-delay-100">
              <Logo className="size-8 md:size-9" />
              <span className="text-[1.625rem] font-semibold leading-none tracking-[-0.02em] text-[var(--brand-500)] md:text-[1.875rem]">
                NextRush
              </span>
            </div>

            <h1 className="mb-5 max-w-[30rem] text-[2.5rem] font-semibold leading-[1.08] tracking-[-0.025em] text-fd-foreground sm:text-[2.875rem] lg:text-[3rem] xl:text-[3.375rem] animate-fade-up motion-reduce:animate-none animate-delay-100">
              Build backend systems with{' '}
              <span className="text-[var(--brand-500)]">explicit control.</span>
            </h1>

            <p className="mb-8 max-w-[32rem] text-[1.0625rem] leading-[1.7] text-fd-muted-foreground animate-fade-up motion-reduce:animate-none animate-delay-200">
              A TypeScript-first backend framework for composable HTTP APIs — explicit
              routing and middleware with zero hidden behavior. Start with a small core
              and scale without unnecessary framework complexity.
            </p>

            <div className="flex flex-wrap items-center gap-3 animate-fade-up motion-reduce:animate-none animate-delay-300">
              <Link
                href={DOCS_GETTING_STARTED}
                className="btn-primary inline-flex min-h-11 items-center justify-center gap-2 px-6 text-base"
              >
                Get started
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <a
                href="https://github.com/0xTanzim/nextrush"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-outline inline-flex min-h-11 items-center justify-center gap-2 px-6 text-base"
              >
                <GitHubIcon className="size-4" />
                View on GitHub
              </a>
            </div>

            <ul
              aria-label="Framework principles"
              className="mt-9 grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4 lg:grid-cols-2 animate-fade-up motion-reduce:animate-none animate-delay-400"
            >
              {principles.map((principle) => {
                const Icon = principle.icon;
                return (
                  <li key={principle.title} className="flex min-w-0 gap-2.5">
                    <Icon className="mt-0.5 size-5 shrink-0 text-[var(--brand-500)]" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold tracking-tight text-fd-foreground">
                        {principle.title}
                      </span>
                      <span className="mt-0.5 block text-[0.8125rem] leading-snug text-fd-muted-foreground">
                        {principle.microcopy}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="min-w-0">
            <HeroCodeExample />
          </div>
        </div>

        <ul
          aria-label="Framework guarantees"
          className="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-2.5 text-sm text-fd-muted-foreground md:mt-12 animate-fade-up motion-reduce:animate-none animate-delay-500"
        >
          {trustItems.map((label) => (
            <li key={label} className="inline-flex items-center gap-1.5">
              <Check className="size-4 text-[var(--success)]" aria-hidden="true" />
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

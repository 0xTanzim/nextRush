import { ArrowRight, Check } from 'lucide-react';
import Link from 'next/link';
import { HeroCodeExample } from '@/components/home/hero-code-example';
import { GitHubIcon } from '@/components/icons/github-icon';
import { DOCS_GETTING_STARTED } from '@/lib/docs-links';

const trustItems = [
  'Zero third-party runtime dependencies',
  '12 boot-time IR invariants',
  'Web-standard APIs · MIT Licensed',
] as const;

export function Hero() {
  return (
    <section aria-labelledby="hero-heading" className="relative">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 55% 48% at 18% -5%, color-mix(in srgb, var(--brand-solid) 14%, transparent), transparent 62%), radial-gradient(ellipse 48% 44% at 86% 0%, color-mix(in srgb, var(--brand-solid) 8%, transparent), transparent 62%)',
        }}
      >
        <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[var(--surface-page)] to-transparent" />
      </div>
      <div className="relative container mx-auto px-4 pt-10 pb-14 md:pt-14 lg:pt-16 lg:pb-20">
        <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,42fr)_minmax(0,58fr)] lg:gap-12">
          <div className="min-w-0">
            <div className="mb-6 inline-flex max-w-full flex-wrap items-center gap-2 rounded-md border border-fd-border bg-fd-card px-3 py-1 animate-fade-up motion-reduce:animate-none">
              <span
                aria-hidden="true"
                className="inline-flex size-1.5 shrink-0 rounded-full bg-[var(--status-success)]"
              />
              <span className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-fd-muted-foreground">
                <span>Bun</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Node.js 24+</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Deno</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Edge</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Lambda</span>
                <span aria-hidden="true" className="text-fd-muted-foreground">/</span>
                <span>Next.js</span>
              </span>
            </div>

            <h1
              id="hero-heading"
              className="mb-5 max-w-[30rem] break-words hyphens-auto text-[2.5rem] font-semibold leading-[1.08] tracking-[-0.025em] text-fd-foreground sm:text-[2.875rem] lg:text-[3rem] xl:text-[3.375rem] animate-fade-up motion-reduce:animate-none animate-delay-100"
            >
              {'Build backend '}
              <span className="inline-block max-w-full hyphens-manual">systems</span>
              {' with '}
              <span className="inline-block max-w-full text-[var(--brand-solid)]">explicit control.</span>
            </h1>

            <p className="mb-8 max-w-[32rem] text-[1.0625rem] leading-[1.7] text-fd-muted-foreground animate-fade-up motion-reduce:animate-none animate-delay-200">
              A compiled-IR TypeScript backend framework with functional and
              zero-reflect-metadata Class/DI tracks. Write once against Web standards and
              run on Bun, Node.js 24+, Deno, Edge, Lambda, or Next.js App Router.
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
                <span className="sr-only"> (opens in new tab)</span>
              </a>
            </div>

            <ul
              aria-label="Framework guarantees"
              className="mt-7 grid gap-2 text-sm text-fd-muted-foreground animate-fade-up motion-reduce:animate-none animate-delay-300"
            >
              {trustItems.map((label) => (
                <li key={label} className="inline-flex items-start gap-1.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-[var(--status-success)]" aria-hidden="true" />
                  <span>{label}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="min-w-0">
            <HeroCodeExample />
          </div>
        </div>
      </div>
    </section>
  );
}

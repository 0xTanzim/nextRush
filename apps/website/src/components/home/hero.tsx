import { ArrowRight, GitFork } from 'lucide-react';
import Link from 'next/link';
import { Logo } from '@/components/logo';
import { DOCS_GETTING_STARTED } from '@/lib/docs-links';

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
      <div className="relative container mx-auto px-4 pt-10 pb-8 md:pt-14 md:pb-10">
        <div className="mx-auto flex max-w-[720px] flex-col items-center text-center">
          <div className="mb-7 inline-flex items-center gap-2 rounded-md border border-fd-border bg-fd-card px-3 py-1 animate-fade-up motion-reduce:animate-none">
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

          <div className="relative mb-5 flex items-center gap-3.5 animate-fade-up motion-reduce:animate-none animate-delay-100">
            <span
              aria-hidden
              className="absolute -inset-x-10 -inset-y-6 -z-10 rounded-full bg-[radial-gradient(ellipse_at_center,color-mix(in_srgb,var(--brand-500)_18%,transparent),transparent_70%)] blur-md"
            />
            <Logo className="size-9 md:size-12" aria-hidden="true" />

            <h1 className="text-[3rem] font-semibold leading-none tracking-[-0.03em] text-[var(--brand-500)] md:text-[3.6rem]">NextRush</h1>
          </div>

          <p className="mb-4 text-[1.4375rem] font-medium tracking-[-0.02em] text-fd-foreground md:text-[1.625rem] animate-fade-up motion-reduce:animate-none animate-delay-200">
            TypeScript-first backend framework
          </p>

          <p className="mb-3 text-[1.0625rem] font-normal text-fd-muted-foreground animate-fade-up motion-reduce:animate-none animate-delay-200">
            Explicit architecture. Zero hidden behavior.
          </p>

          <p className="mb-8 max-w-[36rem] text-[1.0625rem] leading-[1.7] text-fd-muted-foreground animate-fade-up motion-reduce:animate-none animate-delay-300">
            Build composable HTTP APIs with explicit routing and middleware.
            <br className="hidden sm:block" />
            Start with a small core and scale without hidden framework behavior.
          </p>

          <div className="flex flex-col gap-3 sm:flex-row animate-fade-up motion-reduce:animate-none animate-delay-400">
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
              <GitFork className="size-4" aria-hidden="true" />
              View on GitHub
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

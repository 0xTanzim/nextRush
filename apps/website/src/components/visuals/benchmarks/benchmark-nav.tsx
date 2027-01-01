'use client';

import Link from 'next/link';

export type BenchmarkSectionId = 'nextrush' | 'fastify' | 'saltyaom' | 'methodology';

const ITEMS: ReadonlyArray<{
  readonly id: BenchmarkSectionId;
  readonly label: string;
  readonly sub: string;
  readonly href: string;
}> = [
  {
    id: 'nextrush',
    label: 'NextRush Suite',
    sub: 'Bun & Node · 64c–1024c',
    href: '/docs/benchmarks',
  },
  {
    id: 'fastify',
    label: 'Fastify Suite',
    sub: 'Community · Node',
    href: '/docs/benchmarks/fastify-suite',
  },
  {
    id: 'saltyaom',
    label: 'SaltyAom Suite',
    sub: 'Community · 32 targets',
    href: '/docs/benchmarks/saltyaom-suite',
  },
  {
    id: 'methodology',
    label: 'Methodology & Data',
    sub: 'Fairness & raw archive',
    href: '/docs/benchmarks/methodology',
  },
];

export function BenchmarkSuiteNav({ active }: { readonly active: BenchmarkSectionId }) {
  return (
    <nav
      aria-label="Benchmark suites"
      className="not-prose my-5 grid grid-cols-2 gap-2 rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-1.5 shadow-[var(--ds-shadow-l2)] sm:grid-cols-4"
    >
      {ITEMS.map((item) => {
        const isCurrent = item.id === active;
        return (
          <Link
            key={item.id}
            href={item.href}
            aria-current={isCurrent ? 'page' : undefined}
            className="group flex flex-col rounded-lg border px-3 py-2 text-left no-underline transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)]"
            style={{
              background: isCurrent ? 'var(--ds-fn-wash)' : 'transparent',
              borderColor: isCurrent ? 'var(--ds-fn-border)' : 'transparent',
            }}
          >
            <span
              className="text-xs font-semibold tracking-tight sm:text-[13px]"
              style={{ color: isCurrent ? 'var(--ds-fn-text)' : 'var(--ds-fg)' }}
            >
              {item.label}
            </span>
            <span
              className="mt-0.5 text-[11px] leading-tight"
              style={{ color: isCurrent ? 'var(--ds-fn-text)' : 'var(--ds-fg-muted)' }}
            >
              {item.sub}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

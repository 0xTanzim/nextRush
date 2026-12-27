'use client';

import { getPackageLinks } from '@/lib/package-links';
import type { PackageCategory, PackageEntry, PackageStatus } from '@/lib/package-registry-types';
import { BookOpen, FileText, PackageSearch, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

const CATEGORIES: readonly PackageCategory[] = [
  'Core',
  'Class Runtime',
  'Security',
  'Request Data',
  'Responses',
  'Observability',
  'Real-time & Events',
  'Adapters',
  'Ecosystem',
  'Tooling',
];

interface PackagesAZTableProps {
  readonly packages: readonly PackageEntry[];
}

export function PackagesAZTable({ packages }: PackagesAZTableProps) {
  const [category, setCategory] = useState<PackageCategory | 'All'>('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (category !== 'All' && pkg.category !== category) return false;
      if (!normalizedQuery) return true;
      return (
        pkg.name.toLowerCase().includes(normalizedQuery) ||
        pkg.summary.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [packages, category, query]);

  const grouped = useMemo(() => {
    const byCategory = new Map<PackageCategory, PackageEntry[]>();
    for (const pkg of filtered) {
      const bucket = byCategory.get(pkg.category) ?? [];
      bucket.push(pkg);
      byCategory.set(pkg.category, bucket);
    }
    for (const bucket of byCategory.values()) {
      bucket.sort((a, b) => a.name.localeCompare(b.name));
    }
    return CATEGORIES.filter((c) => byCategory.has(c)).map((c) => ({
      category: c,
      entries: byCategory.get(c)!,
    }));
  }, [filtered]);

  return (
    <div className="not-prose my-6 space-y-5">
      <div
        className="ds-pastel-card flex flex-col gap-3 p-4"
        style={{
          ['--ds-card-tint' as string]: 'var(--ds-fg)',
          backgroundColor: 'var(--ds-card)',
          borderColor: 'var(--ds-line)',
        }}
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <label className="relative flex min-w-0 flex-1 items-center">
            <span className="sr-only">Search packages</span>
            <Search
              className="pointer-events-none absolute left-3 size-4 text-[var(--ds-fg-subtle)]"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${packages.length} packages by name or summary`}
              className="ds-focus min-h-9 w-full rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] pl-9 pr-3 text-sm text-[var(--ds-fg)] placeholder:text-[var(--ds-fg-subtle)]"
            />
          </label>
          <p className="shrink-0 font-mono text-xs tabular-nums text-[var(--ds-fg-muted)]">
            <span className="font-semibold text-[var(--ds-fg)]">{filtered.length}</span> /{' '}
            {packages.length} packages
          </p>
        </div>

        <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
          <legend className="sr-only">Filter packages by category</legend>
          <FilterPill
            label="All"
            count={packages.length}
            active={category === 'All'}
            onClick={() => setCategory('All')}
          />
          {CATEGORIES.map((c) => {
            const count = packages.filter((p) => p.category === c).length;
            if (count === 0) return null;
            return (
              <FilterPill
                key={c}
                label={c}
                count={count}
                active={category === c}
                onClick={() => setCategory(c)}
              />
            );
          })}
        </fieldset>
      </div>

      {grouped.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--ds-line)] bg-[var(--ds-card)] px-6 py-14 text-center">
          <PackageSearch className="size-8 text-[var(--ds-fg-subtle)]" aria-hidden />
          <p className="text-sm text-[var(--ds-fg-muted)]">
            No packages match &ldquo;{query}&rdquo;.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('All');
            }}
            className="ds-focus cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold text-[var(--ds-fn-text)] hover:underline"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {grouped.map((group) => (
            <CategorySection key={group.category} category={group.category} entries={group.entries} />
          ))}
        </div>
      )}
    </div>
  );
}

function CategorySection({
  category,
  entries,
}: {
  readonly category: PackageCategory;
  readonly entries: readonly PackageEntry[];
}) {
  return (
    <section
      className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
      style={{ boxShadow: 'var(--ds-shadow-l2)' }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--ds-fg)]">
          {category}
        </h3>
        <span className="rounded-full border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-[var(--ds-fg-muted)]">
          {entries.length}
        </span>
      </div>
      <div className="divide-y divide-[var(--ds-line-subtle)]">
        {entries.map((pkg) => (
          <PackageRow key={pkg.name} pkg={pkg} />
        ))}
      </div>
    </section>
  );
}

function PackageRow({ pkg }: { readonly pkg: PackageEntry }) {
  const links = getPackageLinks(pkg.name);
  return (
    <div className="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-[var(--ds-elevated)] sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <code className="ds-api text-[12.5px] font-semibold text-[var(--ds-fg)]">{pkg.name}</code>
          <StatusBadge status={pkg.status} />
          <span className="font-mono text-[10.5px] tabular-nums text-[var(--ds-fg-subtle)]">
            v{pkg.sinceVersion}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">{pkg.summary}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:justify-end">
        {links.guide ? (
          <Link
            href={links.guide}
            className="ds-focus inline-flex items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 py-1 text-xs font-medium text-[var(--ds-fg-secondary)] transition-colors hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]"
          >
            <BookOpen className="size-3.5" aria-hidden />
            Guide
          </Link>
        ) : null}
        {links.reference ? (
          <Link
            href={links.reference}
            className="ds-focus inline-flex items-center gap-1 rounded-lg border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-2.5 py-1 text-xs font-semibold text-[var(--ds-fn-text)] transition-colors hover:bg-[var(--ds-card)]"
          >
            <FileText className="size-3.5" aria-hidden />
            Reference
          </Link>
        ) : (
          <span className="rounded-lg border border-dashed border-[var(--ds-line)] px-2.5 py-1 font-mono text-[10.5px] text-[var(--ds-fg-subtle)]">
            Catalog only
          </span>
        )}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { readonly status: PackageStatus }) {
  if (status === 'Stable') return null;
  const isNew = status === 'New';
  return (
    <span
      className="rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide"
      style={{
        backgroundColor: isNew ? 'var(--ds-ok-wash)' : 'var(--ds-warn-wash)',
        borderColor: isNew ? 'var(--ds-ok-border)' : 'var(--ds-warn-border)',
        color: isNew ? 'var(--ds-ok-text)' : 'var(--ds-warn-text)',
      }}
    >
      {status}
    </span>
  );
}

function FilterPill({
  label,
  count,
  active,
  onClick,
}: {
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="ds-focus inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors"
      style={{
        backgroundColor: active ? 'var(--ds-fn-wash)' : 'var(--ds-page)',
        borderColor: active ? 'var(--ds-fn-border)' : 'var(--ds-line)',
        color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
      }}
    >
      <span>{label}</span>
      <span
        className="font-mono text-[10.5px] tabular-nums"
        style={{ color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg-subtle)' }}
      >
        {count}
      </span>
    </button>
  );
}

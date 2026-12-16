'use client';

import { PackageCard } from '@/components/packages/package-card';
import { getPackageLinks } from '@/lib/package-links';
import type { PackageCategory, PackageEntry, PackageTypeBadge } from '@/lib/package-registry-types';
import { Search } from 'lucide-react';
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

const TYPES: readonly PackageTypeBadge[] = ['Core', 'Middleware', 'Extension', 'Adapter', 'Tool'];

interface PackageCatalogProps {
  readonly packages: readonly PackageEntry[];
}

export function PackageCatalog({ packages }: PackageCatalogProps) {
  const [category, setCategory] = useState<PackageCategory | 'All'>('All');
  const [type, setType] = useState<PackageTypeBadge | 'All'>('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (category !== 'All' && pkg.category !== category) return false;
      if (type !== 'All' && pkg.type !== type) return false;
      if (!normalizedQuery) return true;
      return (
        pkg.name.toLowerCase().includes(normalizedQuery) ||
        pkg.summary.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [packages, category, type, query]);

  return (
    <div>
      <div
        className="sticky top-[52px] z-20 mb-6 rounded-xl border border-[var(--border-default)] p-3 sm:p-4"
        style={{ backgroundColor: 'var(--surface-card)' }}
      >
      <div className="mb-3 flex items-center gap-2 rounded-lg border border-fd-border bg-fd-card px-3 py-2">
        <Search className="size-4 shrink-0 text-fd-muted-foreground" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search packages by name or summary…"
          aria-label="Search packages"
          className="w-full bg-transparent text-sm outline-none placeholder:text-fd-muted-foreground"
        />
      </div>

      <fieldset className="mb-4 flex flex-wrap items-center gap-1.5 border-0 m-0 p-0">
        <legend className="sr-only">Filter by area</legend>
        <span className="w-11 shrink-0 text-xs font-semibold uppercase tracking-wider text-fd-muted-foreground" aria-hidden="true">Area</span>
        <FilterPill label="All categories" active={category === 'All'} onClick={() => setCategory('All')} />
        {CATEGORIES.map((c) => (
          <FilterPill key={c} label={c} active={category === c} onClick={() => setCategory(c)} />
        ))}
      </fieldset>

      <fieldset className="mb-4 flex flex-wrap items-center gap-1.5 border-0 m-0 p-0">
        <legend className="sr-only">Filter by kind</legend>
        <span className="w-11 shrink-0 text-xs font-semibold uppercase tracking-wider text-fd-muted-foreground" aria-hidden="true">Kind</span>
        <FilterPill label="All types" active={type === 'All'} onClick={() => setType('All')} />
        {TYPES.map((t) => (
          <FilterPill key={t} label={t} active={type === t} onClick={() => setType(t)} />
        ))}
      </fieldset>

      <p className="text-sm text-fd-muted-foreground">
        {filtered.length} of {packages.length} packages
      </p>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-fd-border bg-fd-card/50 px-6 py-16 text-center">
          <p className="text-fd-muted-foreground">No packages match these filters.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('All');
              setType('All');
            }}
            className="mt-4 inline-flex min-h-9 items-center rounded-lg border border-fd-border bg-fd-card px-4 text-sm font-medium text-fd-foreground transition-colors hover:border-[var(--brand-hover)] hover:text-[var(--brand-hover)]"
          >
            Clear search &amp; filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((pkg) => {
            const links = getPackageLinks(pkg.name);
            return (
              <PackageCard key={pkg.name} pkg={pkg} guideHref={links.guide} referenceHref={links.reference} />
            );
          })}
        </div>
      )}
    </div>
  );
}

function FilterPill({
  label,
  active,
  onClick,
}: {
  readonly label: string;
  readonly active: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-2 py-1 text-xs font-medium transition-colors ${
        active
          ? 'border-[var(--brand-hover)] bg-[var(--brand-wash)] text-[var(--brand-hover)]'
          : 'border-fd-border bg-fd-card text-fd-muted-foreground hover:text-fd-foreground'
      }`}
    >
      {label}
    </button>
  );
}

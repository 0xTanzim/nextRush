import type { PackageStatus, PackageTypeBadge } from '@/lib/package-registry-types';

const TYPE_BADGE_STYLES: Record<PackageTypeBadge, string> = {
  Core: 'bg-[var(--learning-application)]/12 text-[#BC4E08] dark:text-[var(--color-fd-primary)] ring-1 ring-[var(--learning-application)]/25',
  Middleware: 'bg-[var(--learning-context)]/12 text-[#057088] dark:text-[var(--learning-context)] ring-1 ring-[var(--learning-context)]/25',
  Extension: 'bg-[var(--learning-middleware)]/12 text-[var(--learning-middleware)] ring-1 ring-[var(--learning-middleware)]/25',
  Adapter: 'bg-[var(--learning-runtime)]/12 text-[#166534] dark:text-[var(--learning-runtime)] ring-1 ring-[var(--learning-runtime)]/25',

  Tool: 'bg-fd-secondary text-[var(--text-secondary)] ring-1 ring-fd-border',
};

const STATUS_BADGE_STYLES: Record<PackageStatus, string> = {
  Stable: 'bg-emerald-500/12 text-emerald-600 ring-1 ring-emerald-500/25 dark:text-emerald-400',
  New: 'bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-400',
  Deprecated: 'bg-red-500/15 text-red-700 ring-1 ring-red-500/30 dark:text-red-400',
};

export function TypeBadge({ type }: { type: PackageTypeBadge }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wide ${TYPE_BADGE_STYLES[type]}`}
    >
      {type}
    </span>
  );
}

export function StatusBadge({ status }: { status: PackageStatus }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-[0.65rem] font-medium ${STATUS_BADGE_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

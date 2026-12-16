import type { PackageStatus, PackageTypeBadge } from '@/lib/package-registry-types';

const TYPE_BADGE_STYLE =
  'bg-[var(--surface-elevated)] text-[var(--ds-text-secondary)] ring-1 ring-[var(--border-default)]';

const STATUS_BADGE_STYLES: Record<PackageStatus, string> = {
  Stable: 'bg-[var(--surface-elevated)] text-[var(--ds-text-secondary)] ring-1 ring-[var(--border-default)]',
  New: 'bg-[var(--brand-wash)] text-[var(--brand-link)] ring-1 ring-[color-mix(in_srgb,var(--brand-link)_30%,transparent)]',
  Deprecated:
    'bg-[var(--surface-card)] text-[var(--status-danger)] ring-1 ring-[color-mix(in_srgb,var(--status-danger)_35%,transparent)]',
};

export function TypeBadge({ type }: { type: PackageTypeBadge }) {
  return (
    <span
      className={`rounded-md px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${TYPE_BADGE_STYLE}`}
    >
      {type}
    </span>
  );
}

export function StatusBadge({ status }: { status: PackageStatus }) {
  return (
    <span
      className={`rounded-md px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

import Image from 'next/image';
import Link from 'next/link';

export type RuntimeSupportLevel = 'full' | 'partial' | 'none';

export type RuntimeId = 'node' | 'bun' | 'deno' | 'edge' | 'serverless';

export type RuntimeSupportMap = Partial<Record<RuntimeId, RuntimeSupportLevel>>;

export type RuntimeLinkMap = Partial<Record<RuntimeId, string>>;

export interface RuntimeSupportProps {

  support: RuntimeSupportMap;

  links?: RuntimeLinkMap;
}

interface RuntimeMeta {
  label: string;
  icon: string;
}

const runtimeMeta: Record<RuntimeId, RuntimeMeta> = {
  node: { label: 'Node.js', icon: '/icons/nodejs.svg' },
  bun: { label: 'Bun', icon: '/icons/bun.svg' },
  deno: { label: 'Deno', icon: '/icons/deno-svgrepo-com.svg' },
  edge: { label: 'Edge', icon: '/icons/azure-edge-management.svg' },
  serverless: { label: 'Serverless', icon: '/icons/serverless.svg' },
};

const statusMeta: Record<RuntimeSupportLevel, { symbol: string; text: string; color: string }> = {
  full: { symbol: '✅', text: 'Full support', color: 'var(--status-success)' },
  partial: { symbol: '⚠', text: 'Partial support', color: 'var(--status-warning-text)' },
  none: { symbol: '❌', text: 'Not supported', color: 'var(--text-muted)' },
};

const runtimeOrder: RuntimeId[] = ['node', 'bun', 'deno', 'edge', 'serverless'];

export function RuntimeSupport({ support, links }: RuntimeSupportProps) {
  const entries = runtimeOrder.filter((id) => support[id] !== undefined);

  if (entries.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label="Runtime support"
      className="not-prose my-6 flex flex-wrap gap-2"
    >
      {entries.map((id) => {
        const level = support[id];
        if (!level) {
          return null;
        }
        const meta = runtimeMeta[id];
        const status = statusMeta[level];
        const href = links?.[id];

        const content = (
          <>
            <Image src={meta.icon} alt="" width={16} height={16} className="size-4 shrink-0" aria-hidden />
            <span className="text-sm font-medium text-[var(--text-primary)]">{meta.label}</span>
            <span
              className="flex items-center gap-1 text-xs font-medium"
              style={{ color: status.color }}
            >
              <span aria-hidden>{status.symbol}</span>
              <span>{status.text}</span>
            </span>
          </>
        );

        const itemClassName =
          'flex items-center gap-2 rounded-lg border border-[var(--color-fd-border)] bg-[var(--color-fd-card)] px-3 py-1.5';

        return (
          <li key={id}>
            {href ? (
              <Link
                href={href}
                className={`${itemClassName} transition-colors hover:border-[var(--border-strong)]`}
              >
                {content}
              </Link>
            ) : (
              <div className={itemClassName}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

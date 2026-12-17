import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, Info } from 'lucide-react';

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

export function SupportNote({
  href = '/docs/help/compatibility-matrix',
  tone = 'warning',
  title,
  children,
}: {
  href?: string;
  tone?: 'warning' | 'info';
  title?: string;
  children?: ReactNode;
}) {
  const isInfo = tone === 'info';
  const accent = isInfo ? 'var(--brand-doc-link)' : 'var(--status-warning)';
  const accentText = isInfo ? 'var(--brand-doc-link)' : 'var(--status-warning-text)';
  const Icon = isInfo ? Info : AlertCircle;

  return (
    <aside
      className="not-prose mt-3 flex items-start gap-3 rounded-xl px-3.5 py-3"
      style={{
        border: `1px solid color-mix(in srgb, ${accent} 32%, var(--border-default))`,
        background: `color-mix(in srgb, ${accent} 7%, var(--surface-card))`,
      }}
    >
      <span
        aria-hidden
        className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg"
        style={{
          background: `color-mix(in srgb, ${accent} 18%, transparent)`,
          color: accentText,
        }}
      >
        <Icon className="size-4" strokeWidth={2.25} />
      </span>
      <p className="text-sm leading-relaxed text-[var(--ds-text-secondary)]">
        <strong className="font-semibold text-[var(--ds-text-primary)]">
          {title ?? 'What “Partial” means.'}{' '}
        </strong>
        {children ??
          (() => (
            <>
              The adapter works but is not yet verified against the real platform in CI (see the{' '}
              <a
                href={href}
                className="font-medium text-[var(--brand-doc-link)] underline decoration-[color-mix(in_srgb,var(--brand-doc-link)_45%,transparent)] underline-offset-4 hover:text-[var(--brand-hover)]"
              >
                compatibility matrix
              </a>
              ) — not that it&rsquo;s missing features.
            </>
          ))()}
      </p>
    </aside>
  );
}

export type RuntimeCellTone = 'success' | 'warning' | 'muted' | 'mono';

export type RuntimeCell = string | { text: string; tone?: RuntimeCellTone };

export interface RuntimeTableRow {
  label: string;
  node: RuntimeCell;
  bun: RuntimeCell;
  deno: RuntimeCell;
  edge: RuntimeCell;
  serverless: RuntimeCell;
}

function RuntimeCellValue({ cell }: { cell: RuntimeCell }) {
  if (typeof cell === 'string') {
    return <span>{cell}</span>;
  }
  if (cell.tone === 'mono') {
    return <code className="rt-mono">{cell.text}</code>;
  }
  if (cell.tone === 'success' || cell.tone === 'warning' || cell.tone === 'muted') {
    const symbol = cell.tone === 'success' ? '✓' : cell.tone === 'warning' ? '!' : '–';
    return (
      <span className={`rt-chip rt-chip--${cell.tone}`}>
        <span aria-hidden>{symbol}</span>
        <span>{cell.text}</span>
      </span>
    );
  }
  return <span>{cell.text}</span>;
}

export function RuntimeTable({
  caption,
  rows,
}: {
  caption?: string;
  rows: RuntimeTableRow[];
}) {
  return (
    <div className="runtime-table not-prose">
      <section className="runtime-table__scroll" tabIndex={0} aria-label={caption ?? 'Runtime comparison table'}>
        <table>
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Criterion</span>
              </th>
              {runtimeOrder.map((id) => (
                <th key={id} scope="col">
                  <span className="runtime-table__head">
                    <Image
                      src={runtimeMeta[id].icon}
                      alt=""
                      width={16}
                      height={16}
                      className="size-4 shrink-0"
                      aria-hidden
                    />
                    {runtimeMeta[id].label}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {runtimeOrder.map((id) => (
                  <td key={id}>
                    <RuntimeCellValue cell={row[id]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export interface DecisionRow {
  situation: string;
  runtime: RuntimeId;
}

export function DecisionTable({ rows }: { rows: DecisionRow[] }) {
  return (
    <div className="runtime-table not-prose">
      <section className="runtime-table__scroll" tabIndex={0} aria-label="Which runtime to pick for each situation">
        <table className="decision-table">
          <caption className="sr-only">
            Which runtime to pick for each situation
          </caption>
          <thead>
            <tr>
              <th scope="col">Your situation</th>
              <th scope="col">Pick this runtime</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.situation}>
                <td>{row.situation}</td>
                <td>
                  <Link
                    href={`/docs/getting-started/runtime/${row.runtime === 'node' ? 'node' : row.runtime}`}
                    className="decision-pick"
                  >
                    <span className="decision-pick__icon" aria-hidden>
                      <Image
                        src={runtimeMeta[row.runtime].icon}
                        alt=""
                        width={16}
                        height={16}
                        className="size-4"
                      />
                    </span>
                    {runtimeMeta[row.runtime].label}
                    <ArrowRight className="size-3.5 opacity-60" aria-hidden />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

const runtimeSupportLevel: Record<RuntimeId, RuntimeSupportLevel> = {
  node: 'full',
  bun: 'full',
  deno: 'full',
  edge: 'partial',
  serverless: 'partial',
};

export function RuntimeCard({
  runtime,
  name,
  tagline,
  bestFor,
  avoidIf,
  href,
  badge,
}: {
  runtime: RuntimeId;
  name?: string;
  tagline: string;
  bestFor: string;
  avoidIf?: string;
  href: string;
  badge?: string;
}) {
  const meta = runtimeMeta[runtime];
  const status = statusMeta[runtimeSupportLevel[runtime]];

  return (
    <a href={href} className={badge ? 'runtime-card runtime-card--default' : 'runtime-card'}>
      {badge ? <span className="runtime-card__badge">{badge}</span> : null}
      <span className="runtime-card__head">
        <span className="runtime-card__icon" aria-hidden>
          <Image src={meta.icon} alt="" width={20} height={20} className="size-5" />
        </span>
        <span>
          <span className="runtime-card__name">{name ?? meta.label}</span>
          <span className="runtime-card__tagline">{tagline}</span>
        </span>
        <span
          className="rt-chip"
          style={{
            color: status.color,
            background: `color-mix(in srgb, ${status.color} 12%, transparent)`,
            marginLeft: 'auto',
          }}
        >
          <span aria-hidden>{status.symbol}</span>
          <span>{status.text}</span>
        </span>
      </span>
      <span className="runtime-card__row">
        <CheckCircle2 className="size-4 shrink-0 text-[var(--status-success-text)]" aria-hidden />
        <span>
          <strong>Best for:</strong> {bestFor}
        </span>
      </span>
      {avoidIf ? (
        <span className="runtime-card__row">
          <AlertTriangle className="size-4 shrink-0 text-[var(--status-warning-text)]" aria-hidden />
          <span>
            <strong>Avoid if:</strong> {avoidIf}
          </span>
        </span>
      ) : null}
    </a>
  );
}

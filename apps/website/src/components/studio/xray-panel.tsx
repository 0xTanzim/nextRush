'use client';

import { CheckCircle2, Cpu, Hash, ShieldAlert } from 'lucide-react';
import type { SandboxXRaySnapshot } from '@/lib/sandbox/contracts';

export function XRayPanel({
  xray,
  previousHash,
  onSelectRoute,
}: {
  readonly xray?: SandboxXRaySnapshot;
  readonly previousHash?: string;
  readonly onSelectRoute?: (method: string, path: string) => void;
}) {
  if (!xray) {
    return (
      <p className="text-xs text-[var(--ds-fg-muted)]">
        Run your app to inspect the live compiled IR, planHash fingerprint, and doctor checks from{' '}
        <code className="ds-api">nextrush/ax</code>.
      </p>
    );
  }

  const hashChanged = Boolean(previousHash && xray.planHash && previousHash !== xray.planHash);

  return (
    <div className="space-y-4">
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-page)] p-3">
          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-muted)]">
            <Hash className="size-3" aria-hidden="true" />
            Plan Hash
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs font-semibold text-[var(--ds-fg)]">
            <span className="truncate">{xray.planHash ? xray.planHash.slice(0, 14) : 'unavailable'}</span>
            {hashChanged && previousHash ? (
              <span className="rounded border border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] px-1.5 py-0.5 text-[10px] text-[var(--ds-fn-text)]">
                Δ {previousHash.slice(0, 6)} → {xray.planHash?.slice(0, 6)}
              </span>
            ) : null}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-page)] p-3">
          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-muted)]">
            <Cpu className="size-3" aria-hidden="true" />
            Compiled IR
          </div>
          <div className="mt-1 ds-tabular font-mono text-xs font-semibold text-[var(--ds-fg)]">
            v{xray.schemaVersion ?? 2} · {xray.routeCount} route{xray.routeCount === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {xray.explainSummary ? (
        <div className="rounded-xl border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] px-3.5 py-2.5 text-xs text-[var(--ds-err-text)]">
          <span className="font-mono font-semibold">404 explain(): </span>
          {xray.explainSummary}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)]">
        <div className="border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-muted)]">
          Compiled Routes (inspectCompiledIR)
        </div>
        <div className="divide-y divide-[var(--ds-line-subtle)]">
          {xray.routes.length === 0 ? (
            <p className="p-3 text-xs text-[var(--ds-fg-muted)]">No compiled routes registered.</p>
          ) : (
            xray.routes.map((route, idx) => {
              const rowContent = (
                <>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="rounded border border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ds-info-text)]">
                      {route.method}
                    </span>
                    <span className="truncate font-semibold text-[var(--ds-fg)]">{route.path}</span>
                    {route.autoHead ? (
                      <span className="text-[10px] text-[var(--ds-fg-subtle)]">auto</span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--ds-fg-muted)]">
                    {route.executionTier ? (
                      <span className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5">
                        {route.executionTier}
                      </span>
                    ) : null}
                    <span className="ds-tabular">{route.stageCount} stg</span>
                  </div>
                </>
              );

              if (onSelectRoute) {
                return (
                  <button
                    key={`${route.method}-${route.path}-${idx}`}
                    type="button"
                    onClick={() => onSelectRoute(route.method, route.path)}
                    title={`Test ${route.method} ${route.path}`}
                    className="ds-focus flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left font-mono text-xs transition-colors hover:bg-[var(--ds-fn-wash)]"
                  >
                    {rowContent}
                  </button>
                );
              }

              return (
                <div
                  key={`${route.method}-${route.path}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 font-mono text-xs"
                >
                  {rowContent}
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-muted)]">
          Doctor &amp; Security Radar
        </h4>
        {xray.doctorFindings.length === 0 && xray.securityFindings.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] px-3.5 py-2.5 text-xs font-medium text-[var(--ds-ok-text)]">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>doctor() reports healthy with 0 warnings.</span>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {[...xray.securityFindings, ...xray.doctorFindings].map((finding, idx) => (
              <li
                key={`${finding.code}-${idx}`}
                className="rounded-xl border border-[var(--ds-warn-border)] bg-[var(--ds-warn-wash)] p-3 text-xs text-[var(--ds-warn-text)]"
              >
                <div className="flex items-center gap-1.5 font-mono font-semibold">
                  <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{finding.code}</span>
                </div>
                <p className="mt-1 opacity-90">{finding.message}</p>
                {finding.fix ? (
                  <p className="mt-1 font-mono text-[11px]">Fix: {finding.fix}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

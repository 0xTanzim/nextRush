'use client';

import { Fragment, useState } from 'react';

const BRIDGE_STAGES = [
  {
    name: 'Route handler',
    detail:
      'Next.js matches app/api/[[...route]]/route.ts and calls the exported handler (e.g. GET) with the raw Request and the route params.',
  },
  {
    name: 'handle()',
    detail:
      'Resolves your app — memoized after the first call — then forwards the request to the engine exactly as received. Nothing is rewritten on the way through.',
  },
  {
    name: 'Engine',
    detail:
      'The same adapter-edge engine behind every edge/serverless target. It runs your middleware chain in order, then dispatches to the matching router.',
  },
  {
    name: 'Your app',
    detail:
      'Your createApp() pipeline: middleware, validation, and handlers. The Response it writes travels all the way back untouched — handle() returns the engine’s own response.',
  },
] as const;

export function BridgeExplorer({ label }: { label?: string }) {
  const [selected, setSelected] = useState(0);
  const stage = BRIDGE_STAGES[selected];

  return (
    <div className="not-prose my-5">
      {label ? (
        <p className="mb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[var(--text-secondary)]">
          {label}
        </p>
      ) : null}
      <fieldset className="m-0 min-w-0 border-0 p-0 flex flex-wrap items-center gap-x-1.5 gap-y-2">
        <legend className="sr-only">Request stages through the Next.js bridge</legend>
        {BRIDGE_STAGES.map((s, i) => {
          const isActive = i === selected;
          return (
            <Fragment key={s.name}>
              <div>
                <button
                  type="button"
                  aria-current={isActive ? 'step' : undefined}
                  onClick={() => setSelected(i)}
                  className={
                    isActive
                      ? 'inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--brand-solid)_10%,var(--color-fd-card))] px-3 py-2.5 min-h-11 text-sm font-semibold text-[var(--text-primary)] ring-1 ring-[color-mix(in_srgb,var(--brand-solid)_40%,transparent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                      : 'inline-flex items-center rounded-full bg-[var(--color-fd-card)] px-3 py-2.5 min-h-11 text-sm font-medium text-[var(--text-primary)] ring-1 ring-[var(--color-fd-border)] transition-colors hover:ring-[color-mix(in_srgb,var(--brand-solid)_45%,var(--color-fd-border))] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2'
                  }
                >
                  {isActive ? (
                    <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--brand-solid)]" />
                  ) : null}
                  {s.name}
                </button>
              </div>
              {i < BRIDGE_STAGES.length - 1 ? (
                <span aria-hidden="true" className="text-[var(--text-secondary)]">
                  →
                </span>
              ) : null}
            </Fragment>
          );
        })}
      </fieldset>
      <div
        aria-live="polite"
        className="mt-3 min-h-[6.5rem] rounded-xl border border-[color-mix(in_srgb,var(--color-fd-border)_80%,transparent)] bg-[var(--color-fd-card)] px-4 py-3"
      >
        <p className="text-sm font-semibold text-[var(--text-primary)]">{stage.name}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{stage.detail}</p>
      </div>
    </div>
  );
}

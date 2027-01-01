'use client';

import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { ScenarioInfo } from './types';

export interface WorkloadPickerProps {
  readonly scenarios: readonly ScenarioInfo[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  readonly includeOverall?: boolean;
  readonly showStepButtons?: boolean;
  readonly label?: string;
}

export function WorkloadPicker({
  scenarios,
  value,
  onChange,
  includeOverall = false,
  showStepButtons = false,
  label = 'Select workload',
}: WorkloadPickerProps) {
  const [open, setOpen] = useState(false);

  const l4l = scenarios.filter((s) => s.fairness === 'like-for-like');
  const idiomatic = scenarios.filter((s) => s.fairness === 'idiomatic');

  const orderedIds = [
    ...(includeOverall ? ['__overall__'] : []),
    ...l4l.map((s) => s.id),
    ...idiomatic.map((s) => s.id),
  ];
  const currentIndex = orderedIds.indexOf(value);
  const currentScenario = scenarios.find((s) => s.id === value);
  const isOverall = value === '__overall__';

  const step = (delta: -1 | 1) => {
    if (orderedIds.length === 0) return;
    const base = currentIndex === -1 ? 0 : currentIndex;
    const next = (base + delta + orderedIds.length) % orderedIds.length;
    onChange(orderedIds[next]);
  };

  return (
    <div className="inline-flex items-center gap-1">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={label}
            className="inline-flex h-9 max-w-[320px] cursor-pointer items-center justify-between gap-2.5 rounded-lg border border-[var(--ds-line-strong)] bg-[var(--ds-card)] px-3 text-left text-xs font-semibold text-[var(--ds-fg)] shadow-xs transition-colors hover:border-[var(--ds-fn-border)] hover:bg-[var(--ds-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)]"
          >
            <span className="flex min-w-0 items-center gap-2">
              {isOverall ? (
                <span className="truncate font-bold text-[var(--ds-fg)]">
                  Overall Geometric Mean
                </span>
              ) : currentScenario ? (
                <>
                  <span className="shrink-0 rounded bg-[var(--ds-fn-wash)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--ds-fn-text)]">
                    {currentScenario.method}
                  </span>
                  <span className="truncate font-bold text-[var(--ds-fg)]">
                    {currentScenario.name}
                  </span>
                </>
              ) : (
                <span className="truncate">Select workload</span>
              )}
            </span>
            <ChevronDown
              className={`size-3.5 shrink-0 text-[var(--ds-fg-muted)] transition-transform duration-150 ${
                open ? 'rotate-180' : ''
              }`}
              aria-hidden
            />
          </button>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            className="z-50 max-h-[380px] w-[330px] overflow-y-auto rounded-xl border border-[var(--ds-line-strong)] bg-[var(--ds-card)] p-1.5 shadow-[var(--ds-shadow-l3)] focus:outline-none"
          >
            {includeOverall ? (
              <div className="mb-1 border-b border-[var(--ds-line-subtle)] pb-1">
                <button
                  type="button"
                  onClick={() => {
                    onChange('__overall__');
                    setOpen(false);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--ds-elevated)]"
                  style={{
                    background: isOverall ? 'var(--ds-fn-wash)' : undefined,
                  }}
                >
                  <div>
                    <div
                      className="text-xs font-bold"
                      style={{ color: isOverall ? 'var(--ds-fn-text)' : 'var(--ds-fg)' }}
                    >
                      Overall Geometric Mean
                    </div>
                    <div className="font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                      Aggregated across all like-for-like workloads
                    </div>
                  </div>
                  {isOverall ? (
                    <Check className="size-3.5 shrink-0 text-[var(--ds-fn-text)]" aria-hidden />
                  ) : null}
                </button>
              </div>
            ) : null}

            <div className="px-2.5 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
              Like-for-Like ({l4l.length})
            </div>
            <div className="space-y-0.5">
              {l4l.map((sc) => {
                const active = sc.id === value;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => {
                      onChange(sc.id);
                      setOpen(false);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--ds-elevated)]"
                    style={{
                      background: active ? 'var(--ds-fn-wash)' : undefined,
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-bold text-[var(--ds-fg-subtle)]">
                          {sc.method}
                        </span>
                        <span
                          className="truncate text-xs font-semibold"
                          style={{ color: active ? 'var(--ds-fn-text)' : 'var(--ds-fg)' }}
                        >
                          {sc.name}
                        </span>
                      </div>
                      <div className="truncate font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                        {sc.path}
                      </div>
                    </div>
                    {active ? (
                      <Check className="size-3.5 shrink-0 text-[var(--ds-fn-text)]" aria-hidden />
                    ) : null}
                  </button>
                );
              })}
            </div>

            {idiomatic.length > 0 ? (
              <>
                <div className="mt-1.5 border-t border-[var(--ds-line-subtle)] px-2.5 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-[var(--ds-warn-text)]">
                  Idiomatic ({idiomatic.length})
                </div>
                <div className="space-y-0.5">
                  {idiomatic.map((sc) => {
                    const active = sc.id === value;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          onChange(sc.id);
                          setOpen(false);
                        }}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--ds-elevated)]"
                        style={{
                          background: active ? 'var(--ds-warn-wash)' : undefined,
                        }}
                      >
                        <div className="min-w-0">
                          <div
                            className="truncate text-xs font-semibold"
                            style={{ color: active ? 'var(--ds-warn-text)' : 'var(--ds-fg)' }}
                          >
                            {sc.name}
                          </div>
                          <div className="truncate font-mono text-[10px] text-[var(--ds-fg-subtle)]">
                            {sc.method} {sc.path}
                          </div>
                        </div>
                        {active ? (
                          <Check
                            className="size-3.5 shrink-0 text-[var(--ds-warn-text)]"
                            aria-hidden
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {showStepButtons ? (
        <div className="inline-flex items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
          <button
            type="button"
            onClick={() => step(-1)}
            aria-label="Previous workload"
            title="Previous workload"
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-[var(--ds-fg-muted)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
          >
            <ChevronLeft className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            aria-label="Next workload"
            title="Next workload"
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-[var(--ds-fg-muted)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
          >
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}

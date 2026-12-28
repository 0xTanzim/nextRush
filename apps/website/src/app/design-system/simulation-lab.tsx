'use client';

import {
  ClsIsolationVisualizer,
  DiScopeVisualizer,
  MiddlewareOnionVisualizer,
  SegmentTrieVisualizer,
  SseStreamVisualizer,
} from '@/components/visuals';
import { Box, GitBranch, Layers, Radio, ShieldCheck } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';

type LabTabId = 'trie' | 'onion' | 'di' | 'cls' | 'sse';

const TABS: ReadonlyArray<{ id: LabTabId; label: string; icon: typeof GitBranch }> = [
  { id: 'trie', label: 'Segment Trie', icon: GitBranch },
  { id: 'onion', label: 'Middleware Onion', icon: Layers },
  { id: 'di', label: 'DI Scopes (@Class)', icon: Box },
  { id: 'cls', label: 'CLS Isolation', icon: ShieldCheck },
  { id: 'sse', label: 'SSE + AbortSignal', icon: Radio },
];

export function SimulationLab() {
  const [activeTab, setActiveTab] = useState<LabTabId>('trie');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = TABS.length - 1;

    if (nextIdx !== null) {
      event.preventDefault();
      setActiveTab(TABS[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div className="ds-bezel min-w-0">
      <div className="ds-bezel-inner overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
          <div
            role="tablist"
            tabIndex={-1}
            aria-label="Interactive runtime visualizers"
            className="flex flex-wrap gap-1"
          >
            {TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`sim-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`sim-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className="ds-focus inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--ds-elevated)' : 'transparent',
                    color: active ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                    boxShadow: active ? 'var(--ds-shadow-l2)' : 'none',
                  }}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>
          <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
            Illustrative runtime trace
          </span>
        </div>

        <div
          id={`sim-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`sim-tab-${activeTab}`}
          className="p-4 sm:p-5"
        >
          {activeTab === 'trie' ? <SegmentTrieVisualizer /> : null}
          {activeTab === 'onion' ? <MiddlewareOnionVisualizer /> : null}
          {activeTab === 'di' ? <DiScopeVisualizer /> : null}
          {activeTab === 'cls' ? <ClsIsolationVisualizer /> : null}
          {activeTab === 'sse' ? <SseStreamVisualizer /> : null}
        </div>
      </div>
    </div>
  );
}

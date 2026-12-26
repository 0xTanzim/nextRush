'use client';

import {
  type ConceptId,
  ConceptMasteryBar,
  DiScopeVisualizer,
  MiddlewareOnionVisualizer,
  SegmentTrieVisualizer,
  SseStreamVisualizer,
  useConceptMastery,
} from '@/components/visuals';
import { Box, GitBranch, Layers, Radio } from 'lucide-react';
import { useState } from 'react';

const TABS: ReadonlyArray<{ id: ConceptId; label: string; icon: typeof GitBranch }> = [
  { id: 'trie', label: 'Segment-Trie Tree', icon: GitBranch },
  { id: 'onion', label: 'Middleware Onion', icon: Layers },
  { id: 'di', label: 'DI Scopes (@Class)', icon: Box },
  { id: 'sse', label: 'SSE + AbortSignal', icon: Radio },
];

export function SimulationLab() {
  const [activeTab, setActiveTab] = useState<ConceptId>('trie');
  const { mastered, unlock, resetAll } = useConceptMastery();

  return (
    <div className="ds-bezel min-w-0">
      <div className="ds-bezel-inner overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
          <div
            role="tablist"
            tabIndex={-1}
            aria-label="Interactive visual learning concepts"
            className="flex flex-wrap gap-1"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`sim-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`sim-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => {
                    const idx = TABS.findIndex((t) => t.id === tab.id);
                    if (e.key === 'ArrowRight') setActiveTab(TABS[(idx + 1) % TABS.length].id);
                    if (e.key === 'ArrowLeft')
                      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
                  }}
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
          <span className="rounded-md border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[11px] text-[var(--ds-fg-muted)]">
            Illustrative simulation
          </span>
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          <ConceptMasteryBar
            mastered={mastered}
            activeConcept={activeTab}
            onSelectConcept={setActiveTab}
            onReset={resetAll}
          />

          <div
            id={`sim-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`sim-tab-${activeTab}`}
          >
            {activeTab === 'trie' ? (
              <SegmentTrieVisualizer
                solved={mastered.includes('trie')}
                onSolved={() => unlock('trie')}
              />
            ) : null}
            {activeTab === 'onion' ? (
              <MiddlewareOnionVisualizer
                solved={mastered.includes('onion')}
                onSolved={() => unlock('onion')}
              />
            ) : null}
            {activeTab === 'di' ? (
              <DiScopeVisualizer
                solved={mastered.includes('di')}
                onSolved={() => unlock('di')}
              />
            ) : null}
            {activeTab === 'sse' ? (
              <SseStreamVisualizer
                solved={mastered.includes('sse')}
                onSolved={() => unlock('sse')}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

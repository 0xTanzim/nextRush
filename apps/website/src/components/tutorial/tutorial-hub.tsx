'use client';

import { HomeFooter } from '@/components/home/home-footer';
import { SiteHeader } from '@/components/site-header';
import { Grid12, SegmentedTabs } from '@/components/visuals';
import { ArrowRight, CheckCircle2, Clock, Code2, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { getCompletedChaptersKey, TUTORIAL_CHAPTERS } from '@/lib/tutorial/chapters';

type TrackFilter = 'all' | 'functional' | 'class';

function readCompletedRaw(): string {
  try {
    return window.localStorage.getItem(getCompletedChaptersKey()) ?? '[]';
  } catch {
    return '[]';
  }
}

export function TutorialHub() {
  const [filter, setFilter] = useState<TrackFilter>('all');
  const completedRaw = useSyncExternalStore(
    (onChange) => {
      window.addEventListener('storage', onChange);
      return () => window.removeEventListener('storage', onChange);
    },
    readCompletedRaw,
    () => '[]',
  );

  const completed = useMemo(() => {
    try {
      const parsed: unknown = JSON.parse(completedRaw);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : [];
    } catch {
      return [];
    }
  }, [completedRaw]);

  const completedSet = useMemo(() => new Set(completed), [completed]);
  const nextChapter =
    TUTORIAL_CHAPTERS.find((ch) => !completedSet.has(ch.slug)) ?? TUTORIAL_CHAPTERS[0];
  const progressPct = Math.round((completedSet.size / TUTORIAL_CHAPTERS.length) * 100);

  const visibleChapters = useMemo(
    () =>
      filter === 'all'
        ? TUTORIAL_CHAPTERS
        : TUTORIAL_CHAPTERS.filter((ch) => ch.track === filter),
    [filter],
  );

  return (
    <div className="flex min-h-screen flex-col bg-[var(--ds-page)] text-[var(--ds-fg)]">
      <SiteHeader />

      <main className="flex-1 py-10 sm:py-14">
        <Grid12>
          <div className="ds-col-full mb-2">
            <p className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-fn-text)]">
              Interactive Tutorial · Zero Setup
            </p>
            <h1 className="ds-type-h1 font-semibold text-[var(--ds-fg)]">
              Learn NextRush in the browser
            </h1>
            <p className="mt-2.5 max-w-[62ch] text-sm leading-relaxed text-[var(--ds-fg-secondary)] sm:text-base">
              Eight short, hands-on chapters powered by the real NextRush L1 core and{' '}
              <code className="ds-api">esbuild-wasm</code> inside an isolated Web Worker. Edit code,
              inspect live traces, and verify checkpoints automatically.
            </p>
          </div>

          <div
            className="ds-col-hero flex flex-col justify-between rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-6"
            style={{ boxShadow: 'var(--ds-shadow-l3)' }}
          >
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="ds-tabular font-mono font-semibold text-[var(--ds-fn-text)]">
                  Chapter {nextChapter.number}
                </span>
                <span className="text-[var(--ds-fg-subtle)]">·</span>
                <span className="inline-flex items-center gap-1 font-mono text-[var(--ds-fg-muted)]">
                  <Clock className="size-3.5" aria-hidden="true" />
                  {nextChapter.duration}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${
                    nextChapter.track === 'class'
                      ? 'border-[var(--ds-cls-border)] bg-[var(--ds-cls-wash)] text-[var(--ds-cls-text)]'
                      : 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]'
                  }`}
                >
                  {nextChapter.track === 'class' ? '@ Class-Based' : 'ƒ Functional'}
                </span>
              </div>
              <h2 className="mt-3 ds-type-h2 font-semibold text-[var(--ds-fg)]">
                {nextChapter.title}
              </h2>
              <p className="mt-2 max-w-[54ch] text-sm leading-relaxed text-[var(--ds-fg-secondary)]">
                {nextChapter.summary}
              </p>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ds-line-subtle)] pt-4">
              <span className="ds-tabular font-mono text-xs text-[var(--ds-fg-muted)]">
                {nextChapter.checkpoints.length} live checkpoints · {nextChapter.difficulty}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/playground"
                  className="ds-focus ds-btn-press inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] px-3 text-xs font-medium text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]"
                >
                  <Code2 className="size-3.5" aria-hidden="true" />
                  Open Playground
                </Link>
                <Link
                  href={`/tutorial/${nextChapter.slug}`}
                  className="ds-focus ds-btn-press inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[var(--ds-brand-solid)] px-4 text-xs font-semibold text-[var(--ds-on-brand)] hover:bg-[var(--ds-brand-solid-hover)]"
                >
                  {completedSet.size > 0 && completedSet.size < TUTORIAL_CHAPTERS.length
                    ? 'Continue chapter'
                    : 'Start learning'}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>

          <div className="ds-col-aside flex flex-col justify-between rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-sidebar)] p-6">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ds-fg-muted)]">
                Your progress
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="ds-tabular text-3xl font-semibold tracking-tight text-[var(--ds-fg)]">
                  {completedSet.size} / {TUTORIAL_CHAPTERS.length}
                </span>
                <span className="text-xs text-[var(--ds-fg-muted)]">chapters passed</span>
              </div>
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[var(--ds-code)]">
                <div
                  className="h-full rounded-full bg-[var(--ds-brand-solid)] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="mt-4 text-xs leading-relaxed text-[var(--ds-fg-muted)]">
                Each chapter saves its own draft locally in your browser. Resetting one chapter
                never touches the others.
              </p>
            </div>
            <div className="mt-5 flex items-center gap-1.5 border-t border-[var(--ds-line-subtle)] pt-3 font-mono text-[11px] text-[var(--ds-fg-subtle)]">
              <Sparkles className="size-3.5" aria-hidden="true" />
              <Link
                href="/tutorials.json"
                prefetch={false}
                className="hover:text-[var(--ds-fg)] hover:underline"
              >
                /tutorials.json AX manifest
              </Link>
            </div>
          </div>

          <div className="ds-col-full mt-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[var(--ds-fg)]">Curriculum</h2>
            <SegmentedTabs
              ariaLabel="Filter tutorial chapters by track"
              value={filter}
              onChange={setFilter}
              items={[
                { id: 'all', label: 'All', badge: String(TUTORIAL_CHAPTERS.length) },
                { id: 'functional', label: 'ƒ Functional', badge: '7' },
                { id: 'class', label: '@ Class-Based', badge: '1' },
              ]}
            />
          </div>

          {visibleChapters.map((chapter) => {
            const done = completedSet.has(chapter.slug);
            return (
              <Link
                key={chapter.slug}
                href={`/tutorial/${chapter.slug}`}
                className={`ds-col-third ds-focus ds-btn-press group flex flex-col justify-between rounded-2xl border p-5 transition-colors ${
                  done
                    ? 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)]'
                    : 'border-[var(--ds-line)] bg-[var(--ds-card)] hover:border-[var(--ds-line-strong)]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="ds-tabular font-mono text-xs font-semibold text-[var(--ds-fn-text)]">
                      {chapter.number}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {done ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[var(--ds-ok-text)]">
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          Done
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
                          {chapter.difficulty}
                        </span>
                      )}
                    </div>
                  </div>
                  <h3 className="mt-2.5 text-sm font-semibold text-[var(--ds-fg)] group-hover:text-[var(--ds-fn-text)]">
                    {chapter.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                    {chapter.summary}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--ds-line-subtle)] pt-3 font-mono text-[11px] text-[var(--ds-fg-subtle)]">
                  <span className="ds-tabular">
                    {chapter.duration} · {chapter.checkpoints.length} checks
                  </span>
                  <span>{chapter.track === 'class' ? '@ Class' : 'ƒ Func'}</span>
                </div>
              </Link>
            );
          })}
        </Grid12>
      </main>

      <HomeFooter />
    </div>
  );
}

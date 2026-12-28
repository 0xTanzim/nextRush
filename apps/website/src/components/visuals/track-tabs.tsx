'use client';

import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useRef,
  useSyncExternalStore,
} from 'react';

export type DocsTrack = 'fn' | 'cls';

const TRACK_STORAGE_KEY = 'nextrush-docs-track';
const TRACK_EVENT_NAME = 'nextrush:docs-track-change';

interface TrackMeta {
  readonly id: DocsTrack;
  readonly symbol: string;
  readonly label: string;
  readonly accentVar: string;
  readonly textVar: string;
  readonly washVar: string;
  readonly borderVar: string;
}

const TRACKS: readonly TrackMeta[] = [
  {
    id: 'fn',
    symbol: 'ƒ',
    label: 'Functional (nextrush)',
    accentVar: 'var(--ds-fn)',
    textVar: 'var(--ds-fn-text)',
    washVar: 'var(--ds-fn-wash)',
    borderVar: 'var(--ds-fn-border)',
  },
  {
    id: 'cls',
    symbol: '@',
    label: 'Class-Based (nextrush/class)',
    accentVar: 'var(--ds-cls)',
    textVar: 'var(--ds-cls-text)',
    washVar: 'var(--ds-cls-wash)',
    borderVar: 'var(--ds-cls-border)',
  },
];

let cachedTrack: DocsTrack | null = null;
let cacheInitialized = false;

function isDocsTrack(value: unknown): value is DocsTrack {
  return value === 'fn' || value === 'cls';
}

function readStoredTrack(): DocsTrack | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(TRACK_STORAGE_KEY);
    return isDocsTrack(stored) ? stored : null;
  } catch {
    return null;
  }
}

function subscribeTrack(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const handleCustom = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    cachedTrack = isDocsTrack(detail) ? detail : readStoredTrack();
    cacheInitialized = true;
    onStoreChange();
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key === TRACK_STORAGE_KEY || event.key === null) {
      cachedTrack = readStoredTrack();
      cacheInitialized = true;
      onStoreChange();
    }
  };

  window.addEventListener(TRACK_EVENT_NAME, handleCustom);
  window.addEventListener('storage', handleStorage);

  return () => {
    window.removeEventListener(TRACK_EVENT_NAME, handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}

function getClientTrackSnapshot(): DocsTrack | null {
  if (!cacheInitialized) {
    cachedTrack = readStoredTrack();
    cacheInitialized = true;
  }
  return cachedTrack;
}

function getServerTrackSnapshot(): DocsTrack | null {
  return null;
}

function setSharedTrack(track: DocsTrack): void {
  cachedTrack = track;
  cacheInitialized = true;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TRACK_STORAGE_KEY, track);
  } catch {
    // Storage may be unavailable in restricted browsing contexts.
  }
  window.dispatchEvent(new CustomEvent<DocsTrack>(TRACK_EVENT_NAME, { detail: track }));
}

interface TrackTabsContextValue {
  readonly activeTrack: DocsTrack;
  readonly baseId: string;
}

const TrackTabsContext = createContext<TrackTabsContextValue | null>(null);

export interface TrackCodeTabsProps {
  readonly title?: string;
  readonly defaultTrack?: DocsTrack;
  readonly className?: string;
  readonly children: ReactNode;
}

export function TrackCodeTabs({
  title,
  defaultTrack = 'fn',
  className = '',
  children,
}: TrackCodeTabsProps) {
  const baseId = useId();
  const storedTrack = useSyncExternalStore(
    subscribeTrack,
    getClientTrackSnapshot,
    getServerTrackSnapshot,
  );
  const activeTrack = storedTrack ?? defaultTrack;
  const tabRefs = useRef<Record<DocsTrack, HTMLButtonElement | null>>({
    fn: null,
    cls: null,
  });

  const selectTrack = useCallback((track: DocsTrack, shouldFocus = false) => {
    setSharedTrack(track);
    if (shouldFocus) {
      tabRefs.current[track]?.focus();
    }
  }, []);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      let nextTrack: DocsTrack | null = null;
      if (event.key === 'ArrowRight') {
        nextTrack = TRACKS[(currentIndex + 1) % TRACKS.length].id;
      } else if (event.key === 'ArrowLeft') {
        nextTrack = TRACKS[(currentIndex - 1 + TRACKS.length) % TRACKS.length].id;
      } else if (event.key === 'Home') {
        nextTrack = TRACKS[0].id;
      } else if (event.key === 'End') {
        nextTrack = TRACKS[TRACKS.length - 1].id;
      }

      if (nextTrack !== null) {
        event.preventDefault();
        selectTrack(nextTrack, true);
      }
    },
    [selectTrack],
  );

  const activeMeta = activeTrack === 'cls' ? TRACKS[1] : TRACKS[0];

  return (
    <TrackTabsContext.Provider value={{ activeTrack, baseId }}>
      <div
        className={`not-prose ds-pastel-card my-5 overflow-hidden ${className}`.trim()}
        data-track-tabs=""
        data-active-track={activeTrack}
        style={{
          ['--ds-pastel-bg' as string]: 'var(--ds-card)',
          ['--ds-pastel-ring' as string]: 'var(--ds-line)',
          ['--ds-pastel-accent' as string]: activeMeta.accentVar,
          ['--ds-pastel-glow' as string]: `color-mix(in srgb, ${activeMeta.accentVar} 18%, transparent)`,
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3 py-2">
          <div
            role="tablist"
            aria-label={title ? `${title} track selector` : 'Implementation track'}
            className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5"
          >
            {TRACKS.map((track, index) => {
              const selected = activeTrack === track.id;
              return (
                <button
                  key={track.id}
                  ref={(node) => {
                    tabRefs.current[track.id] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`${baseId}-tab-${track.id}`}
                  aria-selected={selected}
                  aria-controls={`${baseId}-panel-${track.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectTrack(track.id)}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold leading-tight transition-all duration-200 motion-reduce:transition-none"
                  style={{
                    borderColor: selected ? track.borderVar : 'transparent',
                    backgroundColor: selected ? track.washVar : 'transparent',
                    color: selected ? track.textVar : 'var(--ds-fg-muted)',
                    boxShadow: selected
                      ? `inset 0 1px 0 color-mix(in srgb, var(--ds-card) 85%, transparent), 0 1px 3px color-mix(in srgb, ${track.accentVar} 22%, transparent)`
                      : 'none',
                  }}
                >
                  <span
                    className="font-mono font-bold"
                    style={{ color: selected ? track.textVar : track.accentVar }}
                    aria-hidden="true"
                  >
                    {track.symbol}
                  </span>
                  <span>{track.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 items-center gap-2">
            {title ? (
              <span className="truncate font-mono text-[11px] font-medium text-[var(--ds-fg-muted)]">
                {title}
              </span>
            ) : null}
            <span className="hidden rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)] sm:inline">
              TS
            </span>
          </div>
        </div>

        <div className="min-w-0 bg-[var(--ds-card)] dark:bg-[var(--ds-code)]">{children}</div>
      </div>
    </TrackTabsContext.Provider>
  );
}

export interface TrackPanelProps {
  readonly track: DocsTrack;
  readonly children: ReactNode;
}

export function TrackPanel({ track, children }: TrackPanelProps) {
  const ctx = useContext(TrackTabsContext);

  if (!ctx) {
    return (
      <div data-track-panel={track} className="min-w-0">
        {children}
      </div>
    );
  }

  const isActive = ctx.activeTrack === track;

  return (
    <div
      role="tabpanel"
      id={`${ctx.baseId}-panel-${track}`}
      aria-labelledby={`${ctx.baseId}-tab-${track}`}
      hidden={!isActive}
      tabIndex={isActive ? 0 : -1}
      data-track-panel={track}
      className="ds-focus min-w-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&>figure]:my-0 [&>figure]:rounded-none [&>figure]:border-0 [&>figure]:bg-transparent [&>figure]:shadow-none [&>pre]:my-0 [&>pre]:rounded-none [&>pre]:border-0 [&>p]:m-0 [&>p]:border-t [&>p]:border-[var(--ds-line-subtle)] [&>p]:bg-[var(--ds-code-head)] [&>p]:px-4 [&>p]:py-2.5 [&>p]:text-[12.5px] [&>p]:leading-relaxed [&>p]:text-[var(--ds-fg-secondary)] [&>p_code]:rounded [&>p_code]:border [&>p_code]:border-[color-mix(in_srgb,var(--ds-fg)_12%,transparent)] [&>p_code]:bg-[var(--ds-card)] [&>p_code]:px-1.5 [&>p_code]:py-0.5 [&>p_code]:font-mono [&>p_code]:text-[0.86em] [&>p_code]:text-[var(--ds-fg)]"
    >
      {children}
    </div>
  );
}

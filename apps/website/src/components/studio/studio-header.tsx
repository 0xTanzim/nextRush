'use client';

import { Logo } from '@/components/logo';
import { ArrowLeft, Check, Moon, Play, RotateCcw, Sparkles, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { type ReactNode, useSyncExternalStore } from 'react';

function useIsMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

export interface StudioHeaderProps {
  readonly mode: 'tutorial' | 'playground';
  readonly backHref: string;
  readonly backLabel: string;
  readonly selector?: ReactNode;
  readonly extraActions?: ReactNode;
  readonly onSwitchToOtherMode?: () => void;
  readonly onReset: () => void;
  readonly onRun: () => void;
  readonly onCopyForAi: () => void;
  readonly aiCopied?: boolean;
  readonly running: boolean;
  readonly runFlashKey: number;
  readonly lastDurationMs?: number;
}

export function StudioHeader({
  mode,
  backHref,
  backLabel,
  selector,
  extraActions,
  onSwitchToOtherMode,
  onReset,
  onRun,
  onCopyForAi,
  aiCopied = false,
  running,
  runFlashKey,
  lastDurationMs,
}: StudioHeaderProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useIsMounted();
  const isDark = mounted && resolvedTheme === 'dark';

  return (
    <header
      className="sticky top-0 z-40 flex h-[var(--ds-studio-topbar)] w-full max-w-full items-center justify-between gap-1.5 overflow-hidden border-b px-2.5 sm:gap-2 sm:px-4"
      style={{ backgroundColor: 'var(--ds-sidebar)', borderColor: 'var(--ds-line)' }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
        <Link
          href="/"
          aria-label="NextRush home"
          className="ds-focus inline-flex shrink-0 items-center justify-center rounded-lg p-1.5 text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
        >
          <Logo className="size-5 shrink-0" aria-hidden="true" />
        </Link>

        <Link
          href={backHref}
          className="ds-focus inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 py-1 text-xs font-medium text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">{backLabel}</span>
        </Link>

        <nav
          aria-label="Studio mode switcher"
          className="hidden items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-code)] p-0.5 md:inline-flex"
        >
          {mode === 'tutorial' ? (
            <span className="rounded-[6px] bg-[var(--ds-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--ds-fg)] shadow-[var(--ds-shadow-l2)]">
              Tutorial
            </span>
          ) : (
            <Link
              href="/tutorial"
              className="ds-focus rounded-[6px] px-2.5 py-1 text-xs font-medium text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
            >
              Tutorial
            </Link>
          )}
          {mode === 'playground' ? (
            <span className="rounded-[6px] bg-[var(--ds-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--ds-fg)] shadow-[var(--ds-shadow-l2)]">
              Playground
            </span>
          ) : onSwitchToOtherMode ? (
            <button
              type="button"
              onClick={onSwitchToOtherMode}
              className="ds-focus cursor-pointer rounded-[6px] px-2.5 py-1 text-xs font-medium text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
            >
              Playground
            </button>
          ) : (
            <Link
              href="/playground"
              className="ds-focus rounded-[6px] px-2.5 py-1 text-xs font-medium text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
            >
              Playground
            </Link>
          )}
        </nav>

        {selector ? <div className="min-w-0">{selector}</div> : null}
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        {extraActions}

        <button
          type="button"
          onClick={onCopyForAi}
          aria-label="Copy context for AI"
          className="ds-focus ds-btn-press hidden min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 text-xs font-medium text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)] xl:inline-flex"
        >
          {aiCopied ? (
            <Check className="ds-micro-pop size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
          ) : (
            <Sparkles className="size-3.5" aria-hidden="true" />
          )}
          <span>{aiCopied ? 'Copied' : 'AI'}</span>
        </button>

        <button
          type="button"
          onClick={onReset}
          aria-label="Reset workspace"
          className="ds-focus ds-btn-press inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:border-[var(--ds-line-strong)] hover:text-[var(--ds-fg)]"
        >
          <RotateCcw className="size-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setTheme(isDark ? 'light' : 'dark')}
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
        >
          {isDark ? <Sun className="size-3.5" aria-hidden="true" /> : <Moon className="size-3.5" aria-hidden="true" />}
        </button>

        {lastDurationMs !== undefined ? (
          <span
            key={runFlashKey}
            className="ds-run-flash ds-tabular hidden rounded-md border border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] px-2 py-1 font-mono text-[11px] font-semibold text-[var(--ds-ok-text)] sm:inline-flex"
            aria-live="polite"
          >
            {running ? 'Running…' : `Ran · ${lastDurationMs} ms`}
          </span>
        ) : null}

        <button
          type="button"
          onClick={onRun}
          disabled={running}
          className="ds-focus ds-btn-press inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ds-brand-solid)] px-3 text-xs font-semibold text-[var(--ds-on-brand)] hover:bg-[var(--ds-brand-solid-hover)] disabled:opacity-75"
        >
          <Play
            className={`size-3.5 ${running ? 'animate-pulse' : ''}`}
            aria-hidden="true"
          />
          <span>{running ? 'Running' : 'Run'}</span>
        </button>
      </div>
    </header>
  );
}

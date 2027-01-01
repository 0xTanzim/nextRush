'use client';

import { Check, Download, Maximize2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { downloadPngFromSvgString, downloadSvgString } from './export-utils';

export function VisualCardActions({
  buildSvg,
  filenameBase,
  onOpenFullscreen,
  compact = false,
}: {
  readonly buildSvg: () => string;
  readonly filenameBase: string;
  readonly onOpenFullscreen?: () => void;
  readonly compact?: boolean;
}) {
  const [savedKind, setSavedKind] = useState<'png' | 'svg' | null>(null);
  const [busy, setBusy] = useState(false);

  const handlePng = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const svg = buildSvg();
      await downloadPngFromSvgString(svg, filenameBase, 2);
      setSavedKind('png');
      window.setTimeout(() => setSavedKind(null), 1800);
    } finally {
      setBusy(false);
    }
  };

  const handleSvg = () => {
    const svg = buildSvg();
    downloadSvgString(svg, filenameBase);
    setSavedKind('svg');
    window.setTimeout(() => setSavedKind(null), 1800);
  };

  return (
    <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-0.5">
      <button
        type="button"
        onClick={handlePng}
        disabled={busy}
        title="Download 2× social-ready PNG image with runtime & benchmark metadata"
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold text-[var(--ds-fg-secondary)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)] disabled:opacity-50"
      >
        {savedKind === 'png' ? (
          <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden />
        ) : (
          <Download className="size-3.5" aria-hidden />
        )}
        <span>{savedKind === 'png' ? 'Saved' : 'PNG'}</span>
      </button>

      <button
        type="button"
        onClick={handleSvg}
        title="Download vector SVG with embedded metadata"
        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-[var(--ds-fg-muted)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)]"
      >
        {savedKind === 'svg' ? (
          <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden />
        ) : null}
        <span>{savedKind === 'svg' ? 'Saved' : 'SVG'}</span>
      </button>

      {onOpenFullscreen ? (
        <button
          type="button"
          onClick={onOpenFullscreen}
          title="Expand fullscreen"
          aria-label="Expand fullscreen"
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border-l border-[var(--ds-line-subtle)] px-2 py-1 text-[11px] font-semibold text-[var(--ds-fg-muted)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)]"
        >
          <Maximize2 className="size-3.5" aria-hidden />
          {!compact ? <span className="hidden sm:inline">Expand</span> : null}
        </button>
      ) : null}
    </div>
  );
}

export function VisualFullscreenModal({
  open,
  title,
  subtitle,
  badges,
  onClose,
  buildSvg,
  filenameBase,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly badges?: readonly string[];
  readonly onClose: () => void;
  readonly buildSvg: () => string;
  readonly filenameBase: string;
  readonly children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <dialog
      open
      aria-label={title}
      className="fixed inset-0 z-50 m-0 flex h-screen max-h-none w-screen max-w-none items-center justify-center border-0 bg-transparent p-3 sm:p-6"
    >
      <button
        type="button"
        aria-label="Close fullscreen modal backdrop"
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-[color-mix(in_srgb,var(--ds-page)_78%,transparent)] backdrop-blur-sm"
      />
      <div className="relative z-10 flex max-h-[92vh] w-full max-w-[1320px] flex-col overflow-hidden rounded-2xl border border-[var(--ds-line-strong)] bg-[var(--ds-card)] shadow-[var(--ds-shadow-l3)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ds-line)] bg-[var(--ds-page)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold tracking-tight text-[var(--ds-fg)]">{title}</h3>
              {badges?.map((b) => (
                <span
                  key={b}
                  className="rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-fg-secondary)]"
                >
                  {b}
                </span>
              ))}
            </div>
            {subtitle ? (
              <p className="mt-1 text-xs text-[var(--ds-fg-muted)]">{subtitle}</p>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <VisualCardActions buildSvg={buildSvg} filenameBase={filenameBase} compact />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close fullscreen view"
              className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] p-1.5 text-[var(--ds-fg-secondary)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ds-focus)]"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </dialog>
  );
}

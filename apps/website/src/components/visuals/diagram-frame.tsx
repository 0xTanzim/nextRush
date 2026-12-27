'use client';

import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  FileText,
  Maximize2,
  X,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Mermaid } from '@/components/mdx/mermaid';

export type DiagramZoom = 'fit' | '100' | '125';

export interface DiagramLegendItem {
  readonly label: string;
  readonly tone: 'brand' | 'fn' | 'cls' | 'ok' | 'warn' | 'err' | 'muted';
}

function legendDotColor(tone: DiagramLegendItem['tone']): string {
  switch (tone) {
    case 'brand':
      return 'var(--ds-brand-solid)';
    case 'fn':
      return 'var(--ds-fn)';
    case 'cls':
      return 'var(--ds-cls)';
    case 'ok':
      return 'var(--ds-ok)';
    case 'warn':
      return 'var(--ds-warn)';
    case 'err':
      return 'var(--ds-err)';
    default:
      return 'var(--ds-fg-subtle)';
  }
}

export function DiagramFrame({
  title,
  mode,
  chart,
  children,
  caption,
  track,
  legend,
  axFallback,
}: {
  readonly title: string;
  readonly mode: 'mermaid' | 'schematic';
  readonly chart?: string;
  readonly children?: ReactNode;
  readonly caption?: string;
  readonly track?: 'fn' | 'cls' | 'shared';
  readonly legend?: readonly DiagramLegendItem[];
  readonly axFallback?: string;
}) {
  const [zoom, setZoom] = useState<DiagramZoom>('fit');
  const [modalZoom, setModalZoom] = useState<DiagramZoom>('100');
  const [view, setView] = useState<'diagram' | 'source'>('diagram');
  const [axOpen, setAxOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const diagramKey = `${mode}:${track ?? 'shared'}:${chart ?? ''}`;
  const [errorEntry, setErrorEntry] = useState<{
    readonly key: string;
    readonly message: string;
  } | null>(null);
  const renderError = errorEntry?.key === diagramKey ? errorEntry.message : null;
  const timerRef = useRef<number | null>(null);

  const handleMermaidError = useCallback(
    (message: string | null) => {
      setErrorEntry(message ? { key: diagramKey, message } : null);
    },
    [diagramKey],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(() => {
    const text = chart ?? axFallback ?? title;
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  }, [chart, axFallback, title]);

  const trackBadge =
    track === 'fn'
      ? {
          text: 'ƒ Functional',
          bg: 'var(--ds-fn-wash)',
          fg: 'var(--ds-fn-text)',
          bd: 'var(--ds-fn-border)',
        }
      : track === 'cls'
        ? {
            text: '@ Class-Based',
            bg: 'var(--ds-cls-wash)',
            fg: 'var(--ds-cls-text)',
            bd: 'var(--ds-cls-border)',
          }
        : track === 'shared'
          ? {
              text: 'Shared Core',
              bg: 'var(--ds-bun-wash)',
              fg: 'var(--ds-bun-text)',
              bd: 'var(--ds-bun-border)',
            }
          : null;

  const openFullscreen = useCallback(() => {
    setModalZoom('100');
    dialogRef.current?.showModal();
  }, []);

  const closeFullscreen = useCallback(() => {
    dialogRef.current?.close();
  }, []);

  const zoomWidthClass =
    zoom === '125' ? 'w-full min-w-full' : zoom === '100' ? 'w-max min-w-full' : 'w-full';

  return (
    <figure
      data-diagram-frame=""
      className="not-prose ds-pastel-card my-5 overflow-hidden"
      style={{
        ['--ds-pastel-bg' as string]: 'var(--ds-card)',
        ['--ds-pastel-ring' as string]: 'var(--ds-line)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[var(--ds-fg)]">{title}</span>
          <span className="rounded-md border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ds-fg-muted)]">
            {mode === 'mermaid' ? 'Mermaid' : 'Schematic'}
          </span>
          {trackBadge ? (
            <span
              className="rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold"
              style={{
                backgroundColor: trackBadge.bg,
                color: trackBadge.fg,
                borderColor: trackBadge.bd,
              }}
            >
              {trackBadge.text}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {view === 'diagram' ? (
            <fieldset className="m-0 inline-flex items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <legend className="sr-only">Diagram zoom</legend>
              {(['fit', '100', '125'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  aria-pressed={zoom === level}
                  onClick={() => setZoom(level)}
                  className="ds-focus min-h-6 cursor-pointer rounded-md px-2 font-mono text-[11px] font-medium transition-colors"
                  style={{
                    backgroundColor: zoom === level ? 'var(--ds-card)' : 'transparent',
                    color: zoom === level ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                  }}
                >
                  {level === 'fit' ? 'Fit' : `${level}%`}
                </button>
              ))}
            </fieldset>
          ) : null}

          {chart ? (
            <div className="inline-flex items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <button
                type="button"
                aria-pressed={view === 'diagram'}
                onClick={() => setView('diagram')}
                className="ds-focus inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-mono text-[11px] font-medium"
                style={{
                  backgroundColor: view === 'diagram' ? 'var(--ds-card)' : 'transparent',
                  color: view === 'diagram' ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                }}
              >
                <Eye className="size-3" aria-hidden="true" />
                Diagram
              </button>
              <button
                type="button"
                aria-pressed={view === 'source'}
                onClick={() => setView('source')}
                className="ds-focus inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-mono text-[11px] font-medium"
                style={{
                  backgroundColor: view === 'source' ? 'var(--ds-card)' : 'transparent',
                  color: view === 'source' ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                }}
              >
                <Code2 className="size-3" aria-hidden="true" />
                Source
              </button>
            </div>
          ) : null}

          {chart ? (
            <button
              type="button"
              onClick={handleCopy}
              aria-label={`Copy Mermaid source for ${title}`}
              className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)]"
            >
              {copied ? (
                <Check className="size-3 text-[var(--ds-ok-text)]" aria-hidden="true" />
              ) : (
                <Copy className="size-3" aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy Mermaid'}
            </button>
          ) : null}

          {view === 'diagram' && mode === 'mermaid' && chart ? (
            <button
              type="button"
              onClick={openFullscreen}
              aria-label={`Open ${title} fullscreen`}
              className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
            >
              <Maximize2 className="size-3" aria-hidden="true" />
              Expand
            </button>
          ) : null}

          {axFallback ? (
            <button
              type="button"
              aria-expanded={axOpen}
              onClick={() => setAxOpen((prev) => !prev)}
              className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[11px] font-medium text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)]"
            >
              <FileText className="size-3" aria-hidden="true" />
              Text
            </button>
          ) : null}
        </div>
      </div>

      <div className="ds-thin-scroll overflow-x-auto bg-[var(--ds-code)] p-4">
        {view === 'source' && chart ? (
          <pre className="m-0 overflow-x-auto font-mono text-xs leading-6 text-[var(--ds-fg-secondary)]">
            <code>{chart.trim()}</code>
          </pre>
        ) : renderError && chart ? (
          <div className="space-y-2.5 rounded-lg border border-[var(--ds-err)] bg-[var(--ds-err-wash)] p-3.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[var(--ds-err-text)]">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              <span>Diagram failed to render ({renderError})</span>
            </div>
            <pre className="m-0 overflow-x-auto rounded-md border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] p-2.5 font-mono text-[11.5px] text-[var(--ds-fg-secondary)]">
              <code>{chart.trim()}</code>
            </pre>
          </div>
        ) : (
          <div className={zoomWidthClass} data-zoom={zoom}>
            {mode === 'mermaid' && chart ? (
              <Mermaid
                chart={chart}
                label={title}
                track={track}
                bare
                zoom={zoom}
                onError={handleMermaidError}
              />
            ) : (
              children
            )}
          </div>
        )}
      </div>

      {axFallback ? (
        <>
          <div hidden data-ax-diagram-fallback="true">
            {axFallback}
          </div>
          <div className="ds-disclosure-panel" data-open={axOpen ? 'true' : 'false'}>
            <div className="ds-disclosure-inner">
              <div className="border-t border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-subtle)]">
                  Plain-text diagram summary (AX fallback)
                </div>
                <pre className="m-0 whitespace-pre-wrap font-mono text-[11.5px]">
                  {axFallback.trim()}
                </pre>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {legend?.length || caption ? (
        <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-3.5 py-2 text-xs text-[var(--ds-fg-muted)]">
          {legend && legend.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              {legend.map((item) => (
                <span key={item.label} className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: legendDotColor(item.tone) }}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </span>
              ))}
            </div>
          ) : null}
          {caption ? <span className="text-[var(--ds-fg-secondary)]">{caption}</span> : null}
        </figcaption>
      ) : null}

      <span className="sr-only" aria-live="polite">
        {copied ? 'Mermaid source copied to clipboard.' : ''}
      </span>

      {mode === 'mermaid' && chart ? (
        // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
        <dialog
          ref={dialogRef}
          aria-label={`${title} fullscreen diagram`}
          onClick={(e) => {
            if (e.target === dialogRef.current) closeFullscreen();
          }}
          className="m-auto w-[min(94vw,1280px)] max-w-none overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-0 text-[var(--ds-fg)] backdrop:bg-[color-mix(in_srgb,var(--ds-fg)_45%,transparent)] backdrop:backdrop-blur-[2px]"
          style={{ boxShadow: 'var(--ds-shadow-l4)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[var(--ds-fg)]">{title}</span>
              {trackBadge ? (
                <span
                  className="rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold"
                  style={{
                    backgroundColor: trackBadge.bg,
                    color: trackBadge.fg,
                    borderColor: trackBadge.bd,
                  }}
                >
                  {trackBadge.text}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <fieldset className="m-0 inline-flex items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
                <legend className="sr-only">Fullscreen diagram zoom</legend>
                {(['fit', '100', '125'] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={modalZoom === level}
                    onClick={() => setModalZoom(level)}
                    className="ds-focus min-h-7 cursor-pointer rounded-md px-2.5 font-mono text-[11px] font-medium transition-colors"
                    style={{
                      backgroundColor: modalZoom === level ? 'var(--ds-card)' : 'transparent',
                      color: modalZoom === level ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                    }}
                  >
                    {level === 'fit' ? 'Fit' : `${level}%`}
                  </button>
                ))}
              </fieldset>

              <button
                type="button"
                onClick={closeFullscreen}
                aria-label="Close fullscreen diagram"
                className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            data-diagram-frame=""
            className="ds-thin-scroll max-h-[80vh] overflow-auto bg-[var(--ds-code)] p-6"
          >
            <Mermaid
              chart={chart}
              label={`${title} expanded`}
              track={track}
              bare
              zoom={modalZoom}
            />
          </div>
        </dialog>
      ) : null}
    </figure>
  );
}

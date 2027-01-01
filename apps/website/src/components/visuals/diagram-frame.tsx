'use client';

import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  FileText,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { type PointerEvent, type ReactNode, type WheelEvent, useCallback, useEffect, useRef, useState } from 'react';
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

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const clampScale = (value: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(value.toFixed(2))));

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
  const [view, setView] = useState<'diagram' | 'source'>('diagram');
  const [axOpen, setAxOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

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

  const resetViewport = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const openFullscreen = useCallback(() => {
    resetViewport();
    setModalOpen(true);
    dialogRef.current?.showModal();
  }, [resetViewport]);

  const closeFullscreen = useCallback(() => {
    setModalOpen(false);
    dialogRef.current?.close();
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragOriginRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    setPan({ x: origin.px + (e.clientX - origin.x), y: origin.py + (e.clientY - origin.y) });
  };

  const onPointerUp = () => {
    dragOriginRef.current = null;
    setDragging(false);
  };

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    setScale((prev) => clampScale(prev + delta));
  };

  return (
    <figure
      data-diagram-frame=""
      className="not-prose my-5 overflow-hidden rounded-xl border border-[var(--ds-line)] bg-[var(--ds-card)]"
      style={{ boxShadow: 'var(--ds-shadow-l2)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-xs font-semibold text-[var(--ds-fg)]">{title}</span>
          <span className="shrink-0 rounded border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider text-[var(--ds-fg-muted)]">
            {mode === 'mermaid' ? 'Mermaid' : 'Schematic'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {chart ? (
            <div className="inline-flex items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
              <button
                type="button"
                aria-pressed={view === 'diagram'}
                onClick={() => setView('diagram')}
                className="ds-focus inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-mono text-[11px] font-medium transition-colors"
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
                className="ds-focus inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-mono text-[11px] font-medium transition-colors"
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

          <div className="inline-flex items-center gap-1">
            {chart ? (
              <button
                type="button"
                onClick={handleCopy}
                aria-label={`Copy Mermaid source for ${title}`}
                title="Copy Mermaid source"
                className="ds-focus inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                {copied ? (
                  <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5" aria-hidden="true" />
                )}
              </button>
            ) : null}

            {axFallback ? (
              <button
                type="button"
                aria-expanded={axOpen}
                onClick={() => setAxOpen((prev) => !prev)}
                aria-label="Toggle plain-text summary"
                title="Plain-text summary"
                className="ds-focus inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] transition-colors hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                <FileText className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}

            {view === 'diagram' && mode === 'mermaid' && chart ? (
              <button
                type="button"
                onClick={openFullscreen}
                className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] px-2.5 font-mono text-[11px] font-medium text-[var(--ds-fg)] transition-colors hover:border-[var(--ds-line-strong)] hover:bg-[var(--ds-elevated)]"
              >
                <Maximize2 className="size-3" aria-hidden="true" />
                Expand
              </button>
            ) : null}
          </div>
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
          <div className="w-full" data-zoom="fit">
            {mode === 'mermaid' && chart ? (
              <Mermaid
                chart={chart}
                label={title}
                track={track}
                bare
                zoom="fit"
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
                  Plain-text summary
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
          {caption ? <span className="text-[var(--ds-fg-muted)]">{caption}</span> : null}
        </figcaption>
      ) : null}

      <span className="sr-only" aria-live="polite">
        {copied ? 'Mermaid source copied to clipboard.' : ''}
      </span>

      {mode === 'mermaid' && chart ? (
        // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
        <dialog
          ref={dialogRef}
          aria-label={`${title} fullscreen pan and zoom viewer`}
          onClose={() => setModalOpen(false)}
          onClick={(e) => {
            if (e.target === dialogRef.current) closeFullscreen();
          }}
          className="m-auto w-[min(95vw,1360px)] max-w-none overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-0 text-[var(--ds-fg)] backdrop:bg-black/55 backdrop:backdrop-blur-[2px]"
          style={{ boxShadow: 'var(--ds-shadow-l4)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[var(--ds-fg)]">{title}</div>
              <div className="font-mono text-[10.5px] text-[var(--ds-fg-muted)]">
                Drag to pan · Ctrl + scroll to zoom
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="hidden items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5 sm:inline-flex">
                <button
                  type="button"
                  aria-pressed={view === 'diagram'}
                  onClick={() => setView('diagram')}
                  className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-2 font-mono text-[11px] font-medium"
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
                  className="ds-focus inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-2 font-mono text-[11px] font-medium"
                  style={{
                    backgroundColor: view === 'source' ? 'var(--ds-card)' : 'transparent',
                    color: view === 'source' ? 'var(--ds-fg)' : 'var(--ds-fg-muted)',
                  }}
                >
                  <Code2 className="size-3" aria-hidden="true" />
                  Source
                </button>
              </div>

              <div className="inline-flex items-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-page)] p-0.5">
                <button
                  type="button"
                  onClick={() => setScale((s) => clampScale(s - 0.25))}
                  aria-label="Zoom out"
                  className="ds-focus inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-card)] hover:text-[var(--ds-fg)]"
                >
                  <Minus className="size-3.5" aria-hidden="true" />
                </button>
                <span className="ds-tabular min-w-[3.25rem] text-center font-mono text-[11px] font-semibold text-[var(--ds-fg)]">
                  {Math.round(scale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setScale((s) => clampScale(s + 0.25))}
                  aria-label="Zoom in"
                  className="ds-focus inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-card)] hover:text-[var(--ds-fg)]"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                onClick={resetViewport}
                aria-label="Reset pan and zoom"
                title="Reset view"
                className="ds-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-secondary)] hover:bg-[var(--ds-elevated)] hover:text-[var(--ds-fg)]"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
              </button>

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

          {view === 'source' ? (
            <div className="ds-thin-scroll h-[78vh] overflow-auto bg-[var(--ds-code)] p-6">
              <pre className="m-0 font-mono text-xs leading-6 text-[var(--ds-fg-secondary)]">
                <code>{chart.trim()}</code>
              </pre>
            </div>
          ) : (
            <div
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={onWheel}
              className={`ds-thin-scroll relative flex h-[78vh] w-full select-none items-center justify-center overflow-auto bg-[var(--ds-code)] p-8 ${
                dragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div
                data-diagram-frame=""
                className="w-full max-w-[1080px] transition-transform duration-75 will-change-transform"
                style={{
                  transformOrigin: 'center center',
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
                }}
              >
                {modalOpen ? (
                  <Mermaid
                    chart={chart}
                    label={`${title} expanded`}
                    track={track}
                    bare
                    zoom="fit"
                  />
                ) : null}
              </div>
            </div>
          )}
        </dialog>
      ) : null}
    </figure>
  );
}

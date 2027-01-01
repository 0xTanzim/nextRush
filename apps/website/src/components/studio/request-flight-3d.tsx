'use client';

import {
  ArrowDown,
  Cpu,
  GitBranch,
  Globe,
  Pause,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { SandboxRequest, SandboxRunResult } from '@/lib/sandbox/contracts';

interface FlightPlane {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly meta: string;
  readonly tone: 'ok' | 'info' | 'warn' | 'err' | 'fn';
  readonly icon: 'req' | 'mw' | 'router' | 'ir' | 'res';
}

function PlaneIcon({ icon }: { icon: FlightPlane['icon'] }) {
  if (icon === 'mw') return <Shield className="size-3.5" aria-hidden="true" />;
  if (icon === 'router') return <GitBranch className="size-3.5" aria-hidden="true" />;
  if (icon === 'ir') return <Cpu className="size-3.5" aria-hidden="true" />;
  if (icon === 'res') return <Sparkles className="size-3.5" aria-hidden="true" />;
  return <Globe className="size-3.5" aria-hidden="true" />;
}

export interface RequestFlight3DProps {
  readonly request: SandboxRequest;
  readonly result: SandboxRunResult | null;
  readonly runFlashKey: number;
  readonly compact?: boolean;
}

export function RequestFlight3D({
  request,
  result,
  runFlashKey,
  compact = false,
}: RequestFlight3DProps) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [slowMo, setSlowMo] = useState(false);
  const [is3d, setIs3d] = useState(true);

  const isShortCircuit = Boolean(result && (result.status === 401 || result.status === 403));
  const isError = Boolean(result && (!result.ok || result.compileError || result.runtimeError));

  const planes = useMemo<readonly FlightPlane[]>(() => {
    const headerCount = Object.keys(request.headers).length;
    const planHashShort = result?.xray?.planHash ? result.xray.planHash.slice(0, 10) : 'pending';
    const tier = result?.xray?.routes[0]?.executionTier ?? 'compiled';
    return [
      {
        id: 'req',
        label: 'HTTP Request',
        detail: `${request.method} ${request.path}`,
        meta: `${headerCount} header${headerCount === 1 ? '' : 's'}`,
        tone: 'info',
        icon: 'req',
      },
      {
        id: 'mw',
        label: isShortCircuit ? 'Middleware · Stopped' : 'Middleware & Guards',
        detail: isShortCircuit ? `Blocked early with HTTP ${result?.status}` : 'Onion enter / unwind pass',
        meta: isShortCircuit ? 'short-circuit' : 'next()',
        tone: isShortCircuit ? 'err' : 'fn',
        icon: 'mw',
      },
      {
        id: 'router',
        label: 'Segment Trie Router',
        detail: result?.matchedRoute
          ? `Matched ${result.matchedRoute}`
          : result?.status === 404
            ? result.xray?.explainSummary ?? 'No route matched path'
            : isShortCircuit
              ? 'Skipped (guard stopped request)'
              : 'Waiting for run…',
        meta: result?.matchedRoute ? 'O(depth)' : result?.status === 404 ? '404 miss' : '—',
        tone: result?.status === 404 ? 'err' : isShortCircuit ? 'warn' : result?.matchedRoute ? 'ok' : 'info',
        icon: 'router',
      },
      {
        id: 'ir',
        label: 'Compiled IR & Handler',
        detail: result?.compileError
          ? 'Compile error before IR'
          : isShortCircuit
            ? 'Handler never executed'
            : result
              ? `Tier: ${tier}`
              : 'Pending compilation',
        meta: result?.xray?.planHash ? `#${planHashShort}` : 'ir v2',
        tone: result?.compileError ? 'err' : isShortCircuit ? 'warn' : 'info',
        icon: 'ir',
      },
      {
        id: 'res',
        label: 'Response Envelope',
        detail: result
          ? result.status > 0
            ? `HTTP ${result.status} ${result.ok ? 'OK' : 'Error'}`
            : 'Execution error'
          : 'Ready to run',
        meta: result ? `${result.durationMs} ms` : '0 ms',
        tone: !result ? 'info' : isError ? 'err' : 'ok',
        icon: 'res',
      },
    ];
  }, [request, result, isShortCircuit, isError]);

  const stopIndex = isShortCircuit ? 1 : result?.status === 404 ? 2 : planes.length - 1;

  useEffect(() => {
    if (runFlashKey === 0) return;
    const raf = window.requestAnimationFrame(() => {
      setStep(0);
      setPlaying(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [runFlashKey]);

  useEffect(() => {
    if (!playing) return;
    if (step >= stopIndex) {
      const stop = window.requestAnimationFrame(() => setPlaying(false));
      return () => window.cancelAnimationFrame(stop);
    }
    const timer = window.setTimeout(() => {
      setStep((s) => Math.min(s + 1, stopIndex));
    }, slowMo ? 780 : 280);
    return () => window.clearTimeout(timer);
  }, [playing, step, stopIndex, slowMo]);

  const handleReplay = () => {
    setStep(0);
    setPlaying(true);
  };

  const toneStyle = (tone: FlightPlane['tone'], active: boolean, reached: boolean) => {
    if (!active && !reached) {
      return 'border-[var(--ds-line-subtle)] bg-[var(--ds-page)] text-[var(--ds-fg-muted)] opacity-60';
    }
    if (tone === 'err') {
      return 'border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] text-[var(--ds-err-text)]';
    }
    if (tone === 'warn') {
      return 'border-[var(--ds-warn-border)] bg-[var(--ds-warn-wash)] text-[var(--ds-warn-text)]';
    }
    if (tone === 'ok') {
      return 'border-[var(--ds-ok-border)] bg-[var(--ds-ok-wash)] text-[var(--ds-ok-text)]';
    }
    if (tone === 'fn') {
      return 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]';
    }
    return 'border-[var(--ds-info-border)] bg-[var(--ds-info-wash)] text-[var(--ds-info-text)]';
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => (playing ? setPlaying(false) : step >= stopIndex ? handleReplay() : setPlaying(true))}
            className="ds-focus ds-btn-press inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 text-[11px] font-semibold text-[var(--ds-fg)] hover:border-[var(--ds-line-strong)]"
          >
            {playing ? <Pause className="size-3" /> : <Play className="size-3" />}
            {playing ? 'Pause' : step >= stopIndex ? 'Replay' : 'Play'}
          </button>
          <button
            type="button"
            onClick={handleReplay}
            aria-label="Replay request flight"
            className="ds-focus ds-btn-press inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
          >
            <RotateCcw className="size-3" />
          </button>
          <button
            type="button"
            onClick={() => setSlowMo((v) => !v)}
            aria-pressed={slowMo}
            className={`ds-focus ds-btn-press min-h-7 cursor-pointer rounded-md border px-2 font-mono text-[10px] font-semibold ${
              slowMo
                ? 'border-[var(--ds-fn-border)] bg-[var(--ds-fn-wash)] text-[var(--ds-fn-text)]'
                : 'border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)]'
            }`}
          >
            {slowMo ? '0.25x' : '1x'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setIs3d((v) => !v)}
          aria-pressed={is3d}
          className="ds-focus ds-btn-press min-h-7 cursor-pointer rounded-md border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 font-mono text-[10px] font-medium text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
        >
          {is3d ? '3D Tilt' : 'Flat'}
        </button>
      </div>

      <div className="ds-flight-scene overflow-hidden rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-3 sm:p-4">
        <div
          className={compact ? 'space-y-1.5' : 'space-y-2'}
          style={{
            transform: is3d ? 'rotateX(12deg) translateZ(0)' : 'none',
            transformStyle: 'preserve-3d',
            transition: 'transform 260ms var(--ds-ease-out)',
          }}
        >
          {planes.map((plane, idx) => {
            const active = idx === step;
            const reached = idx < step;
            const bypassed = isShortCircuit && idx > 1 && idx < 4;
            return (
              <div key={plane.id}>
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStep(idx);
                  }}
                  className={`ds-flight-plane ds-focus flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left ${toneStyle(
                    plane.tone,
                    active,
                    reached,
                  )} ${bypassed ? 'ds-flight-bypassed opacity-50' : ''}`}
                  style={{
                    transform: active
                      ? is3d
                        ? 'translateZ(18px) scale(1.015)'
                        : 'translateX(3px)'
                      : 'translateZ(0)',
                    boxShadow: active ? 'var(--ds-shadow-plane-active)' : undefined,
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-current/25 bg-[var(--ds-card)]">
                      {bypassed ? (
                        <ShieldAlert className="size-3.5 text-[var(--ds-err-text)]" aria-hidden="true" />
                      ) : (
                        <PlaneIcon icon={plane.icon} />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[var(--ds-fg)]">
                        {plane.label}
                      </div>
                      <div className="truncate font-mono text-[10px] opacity-85">
                        {plane.detail}
                      </div>
                    </div>
                  </div>
                  <span className="ds-tabular shrink-0 font-mono text-[10px] font-semibold">
                    {plane.meta}
                  </span>
                </button>
                {idx < planes.length - 1 ? (
                  <div className="flex justify-center py-0.5" aria-hidden="true">
                    <ArrowDown
                      className={`size-3 transition-colors ${
                        reached ? 'text-[var(--ds-ok-text)]' : 'text-[var(--ds-fg-subtle)] opacity-45'
                      }`}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <label className="flex items-center gap-3 px-1">
        <span className="ds-tabular shrink-0 font-mono text-[10px] text-[var(--ds-fg-muted)]">
          Stage {step + 1}/{planes.length}
        </span>
        <input
          type="range"
          min={0}
          max={planes.length - 1}
          value={step}
          aria-label="Scrub request flight timeline"
          onChange={(e) => {
            setPlaying(false);
            setStep(Number(e.target.value));
          }}
          className="ds-range flex-1"
          style={{ '--ds-pct': `${(step / (planes.length - 1)) * 100}%` } as React.CSSProperties}
        />
      </label>
    </div>
  );
}

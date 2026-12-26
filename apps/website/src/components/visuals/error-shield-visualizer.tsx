'use client';

import { Check, Copy, Eye, EyeOff, Shield, Terminal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';

const CLI_VERIFY_CMD = 'nextrush request GET /api/users/999 --plain';

export function ErrorShieldVisualizer() {
  const [env, setEnv] = useState<'dev' | 'prod'>('dev');
  const [origin, setOrigin] = useState<'handler' | 'middleware'>('handler');
  const [shutterKey, setShutterKey] = useState(0);
  const [copiedCli, setCopiedCli] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const flip = () => {
    setEnv((e) => (e === 'dev' ? 'prod' : 'dev'));
    setShutterKey((k) => k + 1);
  };

  const copyCli = async () => {
    try {
      await navigator.clipboard.writeText(CLI_VERIFY_CMD);
      setCopiedCli(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedCli(false), 1500);
    } catch {
      setCopiedCli(false);
    }
  };

  const devMessage =
    origin === 'handler'
      ? '  "message": "ECONNREFUSED db-prod-01:5432",'
      : '  "message": "JWT secret missing in auth middleware",';
  const devFix =
    origin === 'handler'
      ? '  "fix": "Check DATABASE_URL and pool limits",'
      : '  "fix": "Set AUTH_JWT_SECRET in .env.local",';

  return (
    <div className="not-prose my-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          One error boundary catches middleware and handler throws, returning nextrush.error.v1 with dev fix hints and automatic prod redaction.
        </p>
        <span className="shrink-0 rounded-full border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-err-text)]">
          nextrush.error.v1
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
          <legend className="sr-only">Error throw origin</legend>
          {(
            [
              ['handler', 'Throw in handler (500)'],
              ['middleware', 'Throw in middleware (500)'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={origin === id}
              onClick={() => setOrigin(id)}
              className="ds-focus min-h-8 cursor-pointer rounded-lg border px-3 text-xs font-semibold"
              style={{
                borderColor: origin === id ? 'var(--ds-fn-border)' : 'var(--ds-line)',
                backgroundColor: origin === id ? 'var(--ds-fn-wash)' : 'var(--ds-page)',
                color: origin === id ? 'var(--ds-fn-text)' : 'var(--ds-fg-secondary)',
              }}
            >
              {label}
            </button>
          ))}
        </fieldset>

        <button
          type="button"
          aria-pressed={env === 'prod'}
          onClick={flip}
          className="ds-focus ds-btn-primary inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold"
        >
          {env === 'dev' ? (
            <>
              <EyeOff className="size-3.5" aria-hidden="true" />
              Flip to production
            </>
          ) : (
            <>
              <Eye className="size-3.5" aria-hidden="true" />
              Flip to development
            </>
          )}
        </button>
      </div>

      <span className="sr-only" aria-live="polite">
        {env === 'dev'
          ? 'Showing development error envelope with fix hints.'
          : 'Showing production redacted error envelope without internal hostnames or fix hints.'}
      </span>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div className="ds-flip-scene">
          <div className="ds-flip-card h-full" data-flipped={env === 'prod'}>
            <div
              aria-hidden={env !== 'dev'}
              inert={env !== 'dev' ? true : undefined}
              className="ds-flip-face relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
              style={{ boxShadow: 'var(--ds-shadow-l3)' }}
            >
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-[2px]"
                style={{ backgroundColor: 'var(--ds-warn)' }}
              />
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-md bg-[var(--ds-warn-wash)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-warn-text)]">
                    DEVELOPMENT · Full diagnostics
                  </span>
                  <Shield className="size-4 text-[var(--ds-warn-text)]" aria-hidden="true" />
                </div>
                <div
                  className="ds-thin-scroll mt-4 overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-3.5 font-mono text-xs leading-relaxed"
                  style={{ boxShadow: 'var(--ds-inner-well)' }}
                >
                  <div><HighlightedLine text="{" mode="json" /></div>
                  <div><HighlightedLine text='  "schema": "nextrush.error.v1",' mode="json" /></div>
                  <div><HighlightedLine text='  "code": "INTERNAL_ERROR",' mode="json" /></div>
                  <div><HighlightedLine text='  "status": 500,' mode="json" /></div>
                  <div className="-mx-2 rounded bg-[var(--ds-warn-wash)] px-2">
                    <HighlightedLine text={devMessage} mode="json" />
                  </div>
                  <div className="-mx-2 rounded bg-[var(--ds-err-wash)] px-2">
                    <HighlightedLine text={devFix} mode="json" />
                  </div>
                  <div><HighlightedLine text='  "traceId": "tr_8f1c0e"' mode="json" /></div>
                  <div><HighlightedLine text="}" mode="json" /></div>
                </div>
              </div>
              <p className="mt-3 text-xs text-[var(--ds-fg-muted)]">
                Humans and coding agents read <code className="ds-api">code</code> and <code className="ds-api">fix</code> to repair faults in one step.
              </p>
            </div>

            <div
              aria-hidden={env !== 'prod'}
              inert={env !== 'prod' ? true : undefined}
              className="ds-flip-face ds-flip-back relative flex flex-col justify-between overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-5"
              style={{ boxShadow: 'var(--ds-shadow-l3)' }}
            >
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-[2px]"
                style={{ backgroundColor: 'var(--ds-ok)' }}
              />
              {shutterKey > 0 ? (
                <span
                  key={shutterKey}
                  aria-hidden="true"
                  className="ds-shutter-sweep pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-[var(--ds-ok)]"
                />
              ) : null}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-md bg-[var(--ds-ok-wash)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-ok-text)]">
                    PRODUCTION · Redacted payload
                  </span>
                  <Shield className="size-4 text-[var(--ds-ok-text)]" aria-hidden="true" />
                </div>
                <div
                  className="ds-thin-scroll mt-4 overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-3.5 font-mono text-xs leading-relaxed"
                  style={{ boxShadow: 'var(--ds-inner-well)' }}
                >
                  <div><HighlightedLine text="{" mode="json" /></div>
                  <div><HighlightedLine text='  "schema": "nextrush.error.v1",' mode="json" /></div>
                  <div><HighlightedLine text='  "code": "INTERNAL_ERROR",' mode="json" /></div>
                  <div><HighlightedLine text='  "status": 500,' mode="json" /></div>
                  <div className="-mx-2 flex items-center justify-between gap-2 rounded bg-[var(--ds-ok-wash)] px-2">
                    <span className="whitespace-pre">
                      <HighlightedLine text='  "message": "Internal error",' mode="json" />
                    </span>
                    <span className="shrink-0 font-mono text-[9px] font-bold uppercase text-[var(--ds-ok-text)]">
                      Redacted
                    </span>
                  </div>
                  <div><HighlightedLine text='  "traceId": "tr_8f1c0e"' mode="json" /></div>
                  <div><HighlightedLine text="}" mode="json" /></div>
                </div>
              </div>
              <p className="mt-3 text-xs text-[var(--ds-ok-text)]">
                Production strips <code className="ds-api">fix</code> and internal hostnames while preserving valid JSON and <code className="ds-api">traceId</code>.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ds-fg)]">Error contract fields</h3>
            <dl className="mt-2.5 space-y-2 text-xs">
              {[
                ['schema', 'Pinned to "nextrush.error.v1" for deterministic parsing.'],
                ['code', 'Stable machine code such as NOT_FOUND or VALIDATION_ERROR.'],
                ['fix', 'Actionable repair hint in dev, omitted in production.'],
                ['traceId', 'Links client reports directly to server logs.'],
              ].map(([k, desc]) => (
                <div
                  key={k}
                  className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-2.5"
                >
                  <dt className="font-mono font-semibold text-[var(--ds-fn-text)]">{k}</dt>
                  <dd className="mt-0.5 text-[var(--ds-fg-secondary)]">{desc}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] px-2.5 py-2 font-mono text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 truncate text-[var(--ds-fg)]">
              <Terminal className="size-3.5 shrink-0 text-[var(--ds-bun-text)]" aria-hidden="true" />
              <code className="truncate">{CLI_VERIFY_CMD}</code>
            </span>
            <button
              type="button"
              onClick={copyCli}
              aria-label="Copy CLI verification command"
              className="ds-focus inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded border border-[var(--ds-line)] bg-[var(--ds-card)] text-[var(--ds-fg-muted)] hover:text-[var(--ds-fg)]"
            >
              {copiedCli ? (
                <Check className="size-3.5 text-[var(--ds-ok-text)]" aria-hidden="true" />
              ) : (
                <Copy className="size-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

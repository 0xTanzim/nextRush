'use client';

import { Eye, EyeOff, Shield } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { HighlightedLine } from './syntax-tokens';
import { PredictChallenge, type PredictChallengeConfig, useConceptMastery } from './visual-stage';

export function ErrorShieldVisualizer() {
  const mastery = useConceptMastery();
  const solved = mastery.mastered.includes('errors');
  const onSolved = useCallback(() => mastery.unlock('errors'), [mastery]);

  const [env, setEnv] = useState<'dev' | 'prod'>('dev');
  const [origin, setOrigin] = useState<'handler' | 'middleware'>('handler');
  const [shutterKey, setShutterKey] = useState(0);

  const flip = () => {
    setEnv((e) => (e === 'dev' ? 'prod' : 'dev'));
    setShutterKey((k) => k + 1);
    onSolved();
  };

  const predictConfig: PredictChallengeConfig = useMemo(
    () => ({
      prompt:
        'Your database throws "ECONNREFUSED db-prod-01.internal:5432" in production. What does NextRush send to the browser?',
      options: [
        {
          id: 'redacted',
          label: 'Generic "Internal error" + traceId — hostname & fix hint are stripped',
          feedback:
            'Flip to Production to see it live: clients only receive code, status, generic message, and traceId while full diagnostics stay in server logs.',
        },
        {
          id: 'raw',
          label: 'The full DB hostname and stack trace so the frontend can debug it',
          feedback:
            'Never! Leaking internal hostnames or stack traces in production is a security vulnerability — NextRush redacts them automatically.',
        },
      ],
      correctId: 'redacted',
      onRevealProof: () => {
        setEnv('prod');
        setShutterKey((k) => k + 1);
      },
    }),
    [],
  );

  const devMessage =
    origin === 'handler'
      ? '  "message": "ECONNREFUSED db-prod-01:5432",'
      : '  "message": "JWT secret missing in auth middleware",';
  const devFix =
    origin === 'handler'
      ? '  "fix": "Check DATABASE_URL and pool limits",'
      : '  "fix": "Set AUTH_JWT_SECRET in .env.local",';

  return (
    <div className="not-prose my-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] px-3.5 py-2.5">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          <span className="mr-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--ds-link)]">
            Mental Model
          </span>
          One error boundary catches throws from both middleware and handlers — teaching humans &amp; AI agents in Dev, redacting secrets in Prod.
        </p>
        <span className="shrink-0 rounded-full border border-[var(--ds-err-border)] bg-[var(--ds-err-wash)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-err-text)]">
          nextrush.error.v1
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset className="m-0 flex gap-1.5 border-0 p-0">
          <legend className="sr-only">Error throw origin</legend>
          {(
            [
              ['handler', 'Throw in Handler (DB 500)'],
              ['middleware', 'Throw in Middleware (Config 500)'],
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
              Flip to Production Shield
            </>
          ) : (
            <>
              <Eye className="size-3.5" aria-hidden="true" />
              Flip to Development View
            </>
          )}
        </button>
      </div>

      <span className="sr-only" aria-live="polite">
        {env === 'dev'
          ? 'Showing Development error envelope with full fix diagnostics.'
          : 'Showing Production redacted error envelope with secrets stripped.'}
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
                    DEVELOPMENT · Teaches with fix hint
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
                Both humans and AI coding agents read <code className="ds-api">code</code> + <code className="ds-api">fix</code> to repair issues in one shot.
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
                    PRODUCTION · Redacted &amp; safe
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
                Valid JSON payload: <code className="ds-api">fix</code> and internal hostnames are removed while <code className="ds-api">traceId</code> stays for support lookups.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-page)] p-5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ds-fg)]">
              Error Contract Fields
            </h3>
            <dl className="mt-3 space-y-2 text-xs">
              {[
                ['schema', 'Pinned to "nextrush.error.v1" so clients & agents parse deterministically.'],
                ['code', 'Stable machine-readable string (NOT_FOUND, VALIDATION_ERROR, INTERNAL_ERROR).'],
                ['fix', 'Actionable repair step in Dev — automatically omitted in Production.'],
                ['traceId', 'Correlates client bug reports straight to server-side structured logs.'],
              ].map(([k, desc]) => (
                <div key={k} className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-card)] p-2.5">
                  <dt className="font-mono font-semibold text-[var(--ds-fn-text)]">{k}</dt>
                  <dd className="mt-0.5 text-[var(--ds-fg-secondary)]">{desc}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>

      <PredictChallenge config={predictConfig} solved={solved} onSolved={onSolved} />
    </div>
  );
}

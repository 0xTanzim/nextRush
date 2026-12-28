'use client';

import { Check, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HighlightedBlock } from './syntax-tokens';

export function ValidationGateVisualizer() {
  const [email, setEmail] = useState('ada@nextrush.dev');
  const [seats, setSeats] = useState('4');

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const seatsNum = Number(seats);
  const seatsOk = Number.isInteger(seatsNum) && seatsNum >= 1 && seatsNum <= 100;
  const allValid = emailOk && seatsOk;

  const issues = useMemo(() => {
    const out: Array<{ path: string; message: string }> = [];
    if (!emailOk) out.push({ path: 'body.email', message: 'Expected a valid email address' });
    if (!seatsOk) out.push({ path: 'body.seats', message: 'Expected an integer between 1 and 100' });
    return out;
  }, [emailOk, seatsOk]);

  const outputJson = allValid
    ? JSON.stringify({ ok: true, typedInput: { email, seats: seatsNum } }, null, 2)
    : JSON.stringify(
        {
          schema: 'nextrush.error.v1',
          code: 'VALIDATION_ERROR',
          status: 400,
          issues,
        },
        null,
        2,
      );

  return (
    <div className="not-prose my-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">
          Validation runs before the handler and returns HTTP 400 VALIDATION_ERROR with exact field paths on invalid input.
        </p>
        <span className="shrink-0 rounded-full border border-[var(--ds-bun-border)] bg-[var(--ds-bun-wash)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-bun-text)]">
          Standard Schema · Zod / Valibot
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-semibold text-[var(--ds-fg)]">
              1. Untrusted JSON input
            </span>
            <button
              type="button"
              onClick={() => {
                setEmail(allValid ? 'not-an-email' : 'ada@nextrush.dev');
                setSeats(allValid ? '999' : '4');
              }}
              className="ds-focus min-h-8 cursor-pointer rounded-md border border-[var(--ds-line)] bg-[var(--ds-page)] px-2.5 font-mono text-[11px] font-semibold text-[var(--ds-fg)] hover:bg-[var(--ds-elevated)]"
            >
              {allValid ? 'Break payload' : 'Restore valid'}
            </button>
          </div>

          <div className="space-y-2.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between font-mono text-xs text-[var(--ds-fg-muted)]">
                <label htmlFor="vg-email">email (string, email)</label>
                <span style={{ color: emailOk ? 'var(--ds-ok-text)' : 'var(--ds-err-text)' }}>
                  {emailOk ? 'valid' : 'invalid'}
                </span>
              </div>
              <input
                id="vg-email"
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="ds-focus min-h-9 w-full rounded-lg border border-[var(--ds-line)] bg-[var(--ds-code)] px-3 font-mono text-xs text-[var(--ds-fg)]"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between font-mono text-xs text-[var(--ds-fg-muted)]">
                <label htmlFor="vg-seats">seats (int, 1 to 100)</label>
                <span style={{ color: seatsOk ? 'var(--ds-ok-text)' : 'var(--ds-err-text)' }}>
                  {seatsOk ? 'valid' : 'out of range'}
                </span>
              </div>
              <input
                id="vg-seats"
                type="text"
                value={seats}
                onChange={(e) => setSeats(e.target.value)}
                className="ds-focus min-h-9 w-full rounded-lg border border-[var(--ds-line)] bg-[var(--ds-code)] px-3 font-mono text-xs text-[var(--ds-fg)]"
              />
            </div>
          </div>
        </div>

        <div
          aria-live="polite"
          className="flex min-w-0 flex-col justify-between rounded-2xl border bg-[var(--ds-card)] p-4"
          style={{ borderColor: allValid ? 'var(--ds-ok-border)' : 'var(--ds-err-border)' }}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[var(--ds-fg)]">
              {allValid ? (
                <Check className="size-4 text-[var(--ds-ok-text)]" aria-hidden="true" />
              ) : (
                <ShieldAlert className="size-4 text-[var(--ds-err-text)]" aria-hidden="true" />
              )}
              2. Gate verdict
            </span>
            <span
              className="rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold"
              style={{
                backgroundColor: allValid ? 'var(--ds-ok-wash)' : 'var(--ds-err-wash)',
                color: allValid ? 'var(--ds-ok-text)' : 'var(--ds-err-text)',
              }}
            >
              {allValid ? '200 HANDLER EXECUTED' : '400 BLOCKED AT GATE'}
            </span>
          </div>
          <pre
            className="ds-thin-scroll flex-1 overflow-x-auto rounded-xl border border-[var(--ds-line-subtle)] bg-[var(--ds-code)] p-3 font-mono text-[11.5px] leading-relaxed"
            style={{ boxShadow: 'var(--ds-inner-well)' }}
          >
            <code>
              <HighlightedBlock code={outputJson} mode="json" />
            </code>
          </pre>
        </div>
      </div>
    </div>
  );
}

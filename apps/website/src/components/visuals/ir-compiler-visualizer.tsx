'use client';

import { ArrowRight, CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { useState } from 'react';

type ScenarioId = 'healthy' | 'auth-reorder' | 'schema-drift' | 'pass-throw';

interface StageDef {
  readonly id: string;
  readonly label: string;
  readonly file: string;
  readonly role: string;
}

interface ScenarioDef {
  readonly id: ScenarioId;
  readonly label: string;
  readonly toneVar: '--ds-ok' | '--ds-err' | '--ds-warn';
  readonly textVar: '--ds-ok-text' | '--ds-err-text' | '--ds-warn-text';
  readonly washVar: '--ds-ok-wash' | '--ds-err-wash' | '--ds-warn-wash';
  readonly statusLabel: string;
  readonly failStageIndex: number | null;
  readonly code: string;
  readonly invariant: string;
  readonly summary: string;
  readonly envelope: string;
}

interface InvariantGroup {
  readonly id: 'structure' | 'routing' | 'security' | 'schema';
  readonly label: string;
  readonly ids: readonly string[];
  readonly owner: string;
  readonly checks: string;
}

const STAGES: readonly StageDef[] = [
  { id: 'app', label: 'Application', file: 'application.ts', role: 'Routes, middleware, guards' },
  { id: 'plan', label: 'Build IR', file: 'plan-builder.ts', role: 'Immutable CompiledAppIR' },
  { id: 'pre', label: 'Verify (pre)', file: 'ir-verify-fast.ts', role: 'IR-INV-01..12 gate' },
  { id: 'compile', label: 'Compile & observe', file: 'compile-app.ts', role: 'Dispatch plan + observers' },
  { id: 'final', label: 'Verify (final)', file: 'ir-verify-fast.ts', role: 'Post-compile seal' },
];

const SCENARIOS: readonly ScenarioDef[] = [
  {
    id: 'healthy',
    label: 'Healthy boot',
    toneVar: '--ds-ok',
    textVar: '--ds-ok-text',
    washVar: '--ds-ok-wash',
    statusLabel: '12 / 12 passed · CompiledApp ready',
    failStageIndex: null,
    code: 'BOOT_OK',
    invariant: 'IR-INV-01..12',
    summary: 'All routes, security stages, mount prefixes, and schema versions pass pre and final checks before binding a socket.',
    envelope: '{\n  "ready": true,\n  "invariantsChecked": 12,\n  "verify": "pre-pass -> final",\n  "status": "CompiledApp sealed"\n}',
  },
  {
    id: 'auth-reorder',
    label: 'Security reorder',
    toneVar: '--ds-err',
    textVar: '--ds-err-text',
    washVar: '--ds-err-wash',
    statusLabel: 'Blocked at Verify (pre)',
    failStageIndex: 2,
    code: 'NR_IR_INVARIANT_VIOLATION',
    invariant: 'IR-INV-08',
    summary: 'A transform pushed READS_BODY before an ENFORCES_AUTHN gate. Boot stops immediately instead of parsing untrusted bodies before auth.',
    envelope: '{\n  "schema": "nextrush.error.v1",\n  "code": "NR_IR_INVARIANT_VIOLATION",\n  "status": 500,\n  "details": { "invariant": "IR-INV-08" },\n  "fix": "Preserve IR invariants."\n}',
  },
  {
    id: 'schema-drift',
    label: 'Schema drift',
    toneVar: '--ds-warn',
    textVar: '--ds-warn-text',
    washVar: '--ds-warn-wash',
    statusLabel: 'Blocked at Compile',
    failStageIndex: 3,
    code: 'NR_IR_SCHEMA_MISMATCH',
    invariant: 'irSchemaVersion',
    summary: 'A custom transform returned a fresh IR object without spreading irSchemaVersion, so it no longer matches CURRENT_IR_SCHEMA_VERSION.',
    envelope: '{\n  "schema": "nextrush.error.v1",\n  "code": "NR_IR_SCHEMA_MISMATCH",\n  "status": 500,\n  "fix": "Spread { ...ir, routes } so irSchemaVersion is preserved."\n}',
  },
  {
    id: 'pass-throw',
    label: 'Observer throws',
    toneVar: '--ds-err',
    textVar: '--ds-err-text',
    washVar: '--ds-err-wash',
    statusLabel: 'Blocked at Compile',
    failStageIndex: 3,
    code: 'NR_IR_PASS_FAILED',
    invariant: 'compile-app.ts',
    summary: 'A plan observer threw a non-IR error during boot. The compiler wraps it with NR_IR_PASS_FAILED so startup fails cleanly.',
    envelope: '{\n  "schema": "nextrush.error.v1",\n  "code": "NR_IR_PASS_FAILED",\n  "status": 500,\n  "fix": "Inspect the throwing observer or pass stack trace."\n}',
  },
];

const INVARIANT_GROUPS: readonly InvariantGroup[] = [
  {
    id: 'structure',
    label: 'Structure',
    ids: ['IR-INV-01', 'IR-INV-02', 'IR-INV-03'],
    owner: 'ir-verify-fast.ts',
    checks: 'Unique stages and route IDs, valid StageKind ordering, single HANDLER per route, and immutable RouteCaps / execution tier flags.',
  },
  {
    id: 'routing',
    label: 'Routing & sync',
    ids: ['IR-INV-04', 'IR-INV-05', 'IR-INV-06', 'IR-INV-07'],
    owner: 'plan-builder.ts',
    checks: 'Prefix/mount ownership consistency, sync-dispatch safety when fallback/telemetry are absent, and normalized method+pattern keys.',
  },
  {
    id: 'security',
    label: 'Security & auth',
    ids: ['IR-INV-08', 'IR-INV-09', 'IR-INV-10'],
    owner: 'plan-builder.ts / ir-verify-fast.ts',
    checks: 'Preserves ENFORCES_AUTHN / ENFORCES_AUTHZ gates, blocks READS_BODY before auth, rejects accessor properties on authPolicy, and honors trace: false.',
  },
  {
    id: 'schema',
    label: 'Seal & fallback',
    ids: ['IR-INV-11', 'IR-INV-12'],
    owner: 'ir-schema.ts / compile-app.ts',
    checks: 'Verifies irSchemaVersion alignment, sealed immutable stage lists, and global fallback ledger parity before traffic is accepted.',
  },
];

export function IrCompilerVisualizer() {
  const [scenarioId, setScenarioId] = useState<ScenarioId>('healthy');
  const [groupId, setGroupId] = useState<InvariantGroup['id']>('security');

  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];
  const group = INVARIANT_GROUPS.find((g) => g.id === groupId) ?? INVARIANT_GROUPS[0];
  const isHealthy = scenario.failStageIndex === null;

  return (
    <div className="not-prose my-6 overflow-hidden rounded-2xl border border-[var(--ds-line)] bg-[var(--ds-card)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ds-line-subtle)] bg-[var(--ds-code-head)] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          {isHealthy ? (
            <ShieldCheck className="size-4 text-[var(--ds-ok-text)]" aria-hidden="true" />
          ) : (
            <ShieldAlert className="size-4 text-[var(--ds-err-text)]" aria-hidden="true" />
          )}
          <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-[var(--ds-fg)]">
            Interactive IR Boot Gate
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SCENARIOS.map((item) => {
            const active = item.id === scenarioId;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setScenarioId(item.id)}
                className="ds-focus cursor-pointer rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: active ? `var(${item.washVar})` : 'transparent',
                  borderColor: active
                    ? `color-mix(in srgb, var(${item.toneVar}) 45%, transparent)`
                    : 'var(--ds-line)',
                  color: active ? `var(${item.textVar})` : 'var(--ds-fg-muted)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5 lg:gap-2">
          {STAGES.map((stage, idx) => {
            const failed = scenario.failStageIndex === idx;
            const skipped = scenario.failStageIndex !== null && idx > scenario.failStageIndex;
            const passed = scenario.failStageIndex === null || idx < scenario.failStageIndex;

            const borderColor = failed
              ? `var(${scenario.toneVar})`
              : passed
                ? 'var(--ds-ok-border)'
                : 'var(--ds-line-subtle)';
            const bgColor = failed
              ? `var(${scenario.washVar})`
              : skipped
                ? 'var(--ds-page)'
                : 'var(--ds-code)';

            return (
              <div key={stage.id} className="flex items-center gap-2">
                <div
                  className="flex h-full min-w-0 flex-1 flex-col rounded-xl border p-3 transition-colors"
                  style={{
                    borderColor,
                    backgroundColor: bgColor,
                    opacity: skipped ? 0.55 : 1,
                  }}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--ds-fg-muted)]">
                      0{idx + 1}
                    </span>
                    {failed ? (
                      <XCircle className="size-3.5 shrink-0" style={{ color: `var(${scenario.textVar})` }} aria-hidden="true" />
                    ) : passed ? (
                      <CheckCircle2 className="size-3.5 shrink-0 text-[var(--ds-ok-text)]" aria-hidden="true" />
                    ) : null}
                  </div>
                  <span className="text-xs font-semibold text-[var(--ds-fg)]">{stage.label}</span>
                  <code className="mt-0.5 truncate font-mono text-[11px] text-[var(--ds-fg-secondary)]">
                    {stage.file}
                  </code>
                  <span className="mt-1 text-[11px] leading-snug text-[var(--ds-fg-muted)]">
                    {failed ? 'Halted at boot' : skipped ? 'Never reached' : stage.role}
                  </span>
                </div>
                {idx < STAGES.length - 1 ? (
                  <ArrowRight className="hidden size-3.5 shrink-0 text-[var(--ds-fg-muted)] lg:block" aria-hidden="true" />
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div className="rounded-xl border border-[var(--ds-line)] bg-[var(--ds-page)] p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span
                className="inline-flex rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold"
                style={{
                  backgroundColor: `var(${scenario.washVar})`,
                  color: `var(${scenario.textVar})`,
                }}
              >
                {scenario.code}
              </span>
              <span className="font-mono text-[11px] text-[var(--ds-fg-muted)]">
                {scenario.statusLabel}
              </span>
            </div>
            <p className="text-sm leading-relaxed text-[var(--ds-fg-secondary)]">{scenario.summary}</p>
            <p className="mt-2 font-mono text-[11px] text-[var(--ds-fg-muted)]">
              Gate: <span className="text-[var(--ds-fg)]">{scenario.invariant}</span>
            </p>
          </div>

          <pre className="m-0 overflow-x-auto rounded-xl border border-[var(--ds-line)] bg-[var(--ds-code)] p-3.5 font-mono text-xs leading-relaxed text-[var(--ds-fg)]">
            <code>{scenario.envelope}</code>
          </pre>
        </div>

        <div className="mt-4 border-t border-[var(--ds-line-subtle)] pt-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-fg-muted)]">
              Inspect invariant group
            </span>
            <div className="flex flex-wrap gap-1">
              {INVARIANT_GROUPS.map((item) => {
                const active = item.id === groupId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setGroupId(item.id)}
                    className="ds-focus cursor-pointer rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--ds-info-wash)' : 'transparent',
                      borderColor: active ? 'var(--ds-info-border)' : 'var(--ds-line-subtle)',
                      color: active ? 'var(--ds-info-text)' : 'var(--ds-fg-muted)',
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--ds-line-subtle)] bg-[var(--ds-page)] p-3">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              {group.ids.map((id) => (
                <span
                  key={id}
                  className="rounded border border-[var(--ds-line)] bg-[var(--ds-card)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ds-fg)]"
                >
                  {id}
                </span>
              ))}
              <span className="ml-auto font-mono text-[11px] text-[var(--ds-fg-muted)]">
                owner: {group.owner}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-[var(--ds-fg-secondary)]">{group.checks}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

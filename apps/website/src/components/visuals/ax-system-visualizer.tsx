'use client';

import { useState } from 'react';
import {
  Check,
  Copy,
  FileJson2,
  GitCompare,
  Layers,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';

type ExplorerTab = 'pipeline' | 'matrix' | 'doctor' | 'schemas';
type MatrixFilter = 'all' | 'protected' | 'public' | 'unauth-mutation';
type DoctorProfile = 'strict-api' | 'public-webhook' | 'internal-service';
type SchemaGroup = 'all' | 'core' | 'introspection' | 'diagnostics' | 'probes' | 'gate' | 'benchmark';

interface PipelineStage {
  readonly id: string;
  readonly step: string;
  readonly title: string;
  readonly badge: string;
  readonly owner: string;
  readonly summary: string;
  readonly command: string;
  readonly bullets: readonly string[];
  readonly snippet: string;
}

const PIPELINE_STAGES: readonly PipelineStage[] = [
  {
    id: 'capture',
    step: '01',
    title: 'Zero-Port Entry Import',
    badge: 'No listener',
    owner: 'packages/dev/src/app-entry',
    summary:
      'Imports src/app.ts (falling back to src/index.ts) with port capture so listen()/serve() never binds a socket. Agents inspect, trace, and diff safely in parallel.',
    command: 'nextrush tree',
    bullets: [
      'Works on both Functional (createApp) and Class/DI (@Module) entries',
      'Zero port conflicts across concurrent CI jobs or coding agents',
      'Reads live runtime topology — never scrapes AST or guesses regexes',
    ],
    snippet: `{
  "schema": "nextrush.cli.v1",
  "ok": true,
  "command": "tree",
  "data": { "entry": "src/app.ts", "portBound": false, "routes": 6 }
}`,
  },
  {
    id: 'model',
    step: '02',
    title: 'CompiledAppIR → Model & Hashes',
    badge: '4 SHA-256 hashes',
    owner: 'packages/ax/src/model.ts',
    summary:
      'Lowers the live app into an immutable CompiledAppIR and deterministic ApplicationModel, hashed with 4 canonical SHA-256 digests for drift detection.',
    command: 'nextrush inspect --ir',
    bullets: [
      'modelHash — canonical structure of routes, mounts, middleware, DI',
      'planHash — compiled execution plan + IR_COMPILER_VERSION',
      'semanticHash & routeSemanticHash — policy, effects, and schema posture',
    ],
    snippet: `{
  "schema": "nextrush.compiler-report.v1",
  "compilerVersion": 2,
  "hashes": {
    "modelHash": "8f3c...a91e",
    "planHash": "41b2...0d7f",
    "semanticHash": "c7e0...22b4"
  }
}`,
  },
  {
    id: 'engines',
    step: '03',
    title: 'Probe, Matrix & Worktree Diff',
    badge: 'In-memory + git',
    owner: 'packages/ax/src/runtime.ts',
    summary:
      'Runs hop-by-hop request traces and CookieJar batch suites directly through toFetchHandler(app), evaluates per-route security matrices, and diffs against git --base in a clean worktree.',
    command: 'nextrush request /api/orders --trace',
    bullets: [
      'request --trace & batch — real middleware/guard timing with withOverrides()',
      'matrix() — flags unauthenticated mutations across POST/PUT/PATCH/DELETE',
      'diff --base HEAD — compiles both refs in isolated git worktrees',
    ],
    snippet: `{
  "schema": "nextrush.trace.v1",
  "method": "GET",
  "path": "/api/orders",
  "status": 200,
  "hops": [
    { "stage": "tenancy", "ms": 0.14 },
    { "stage": "auth.protect", "ms": 0.31 },
    { "stage": "handler", "ms": 0.42 }
  ]
}`,
  },
  {
    id: 'gate',
    step: '04',
    title: 'Verification Receipt & CI Gate',
    badge: 'Exit 0 or 1',
    owner: 'packages/dev/src/commands/ax-gate.ts',
    summary:
      'Combines doctor profiles, model diffs, batch assertions, and optional statistical benchmarks into one machine-readable nextrush.receipt.v1 gate.',
    command: 'nextrush check --base HEAD --strict',
    bullets: [
      'Returns nextrush.receipt.v1 with pass/fail check entries and next actions',
      'Gate commands (diff, check) refuse regressions with nextrush.error.v1',
      'Pass --plain on any command for aligned human-readable terminal tables',
    ],
    snippet: `{
  "schema": "nextrush.receipt.v1",
  "status": "pass",
  "checks": [
    { "id": "doctor:strict-api", "status": "pass" },
    { "id": "diff:HEAD", "status": "pass" },
    { "id": "batch:smoke", "status": "pass" }
  ]
}`,
  },
];

interface MatrixRow {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  readonly path: string;
  readonly policy: 'public' | 'authenticated' | 'authorized' | 'webhook-hmac';
  readonly authn: boolean;
  readonly authz: boolean;
  readonly validated: boolean;
  readonly rateLimit: boolean;
  readonly effects: readonly string[];
  readonly unauthMutation?: boolean;
}

const MATRIX_ROWS: readonly MatrixRow[] = [
  {
    method: 'GET',
    path: '/health',
    policy: 'public',
    authn: false,
    authz: false,
    validated: false,
    rateLimit: false,
    effects: [],
  },
  {
    method: 'POST',
    path: '/webhooks/stripe',
    policy: 'webhook-hmac',
    authn: true,
    authz: false,
    validated: true,
    rateLimit: true,
    effects: ['ENFORCES_AUTHN', 'READS_BODY', 'VALIDATES_INPUT', 'RATE_LIMITS'],
  },
  {
    method: 'GET',
    path: '/api/v1/orders',
    policy: 'authenticated',
    authn: true,
    authz: false,
    validated: true,
    rateLimit: true,
    effects: ['ENFORCES_AUTHN', 'VALIDATES_INPUT', 'RATE_LIMITS'],
  },
  {
    method: 'POST',
    path: '/api/v1/orders',
    policy: 'authorized',
    authn: true,
    authz: true,
    validated: true,
    rateLimit: true,
    effects: ['ENFORCES_AUTHN', 'ENFORCES_AUTHZ', 'READS_BODY', 'VALIDATES_INPUT'],
  },
  {
    method: 'DELETE',
    path: '/api/v1/orders/:id<int>',
    policy: 'public',
    authn: false,
    authz: false,
    validated: false,
    rateLimit: false,
    effects: [],
    unauthMutation: true,
  },
];

interface DoctorFinding {
  readonly code: string;
  readonly severity: 'error' | 'warn' | 'pass';
  readonly group: string;
  readonly message: string;
  readonly fix: string;
}

const DOCTOR_PROFILES: Readonly<Record<DoctorProfile, { readonly label: string; readonly summary: string; readonly findings: readonly DoctorFinding[] }>> = {
  'strict-api': {
    label: 'strict-api',
    summary: 'Default for public SaaS APIs — requires errorHandler(), flags unauthenticated mutations, enforces auth order and rate limits.',
    findings: [
      {
        code: 'AX_UNAUTH_MUTATION',
        severity: 'error',
        group: 'security',
        message: 'DELETE /api/v1/orders/:id<int> mutates state without ENFORCES_AUTHN.',
        fix: 'Attach auth.protect() or explicitly mark intentional public endpoints.',
      },
      {
        code: 'AX_RATE_LIMIT_MISSING',
        severity: 'warn',
        group: 'resilience',
        message: 'Public route POST /auth/login has no RATE_LIMITS stage effect.',
        fix: 'Register rateLimit() from @nextrush/rate-limit before the handler.',
      },
      {
        code: 'AX_ERROR_HANDLER_OK',
        severity: 'pass',
        group: 'lifecycle',
        message: 'errorHandler() is mounted before route dispatch.',
        fix: 'No action needed.',
      },
    ],
  },
  'public-webhook': {
    label: 'public-webhook',
    summary: 'Tuned for webhook receivers — verifies raw-body HMAC verification ordering and replay protection before JSON parsing.',
    findings: [
      {
        code: 'AX_WEBHOOK_HMAC_OK',
        severity: 'pass',
        group: 'security',
        message: 'POST /webhooks/stripe enforces HMAC verification before body consumption.',
        fix: 'No action needed.',
      },
      {
        code: 'AX_REPLAY_STORE_WARN',
        severity: 'warn',
        group: 'security',
        message: 'Webhook verifier uses default in-memory replay store.',
        fix: 'Inject a shared Redis/KV ReplayStore for multi-instance deployments.',
      },
    ],
  },
  'internal-service': {
    label: 'internal-service',
    summary: 'For private mesh/VPC services — relaxes public rate-limit checks while enforcing IR invariants, DI scope safety, and errorHandler().',
    findings: [
      {
        code: 'AX_IR_INVARIANTS_OK',
        severity: 'pass',
        group: 'compiler',
        message: 'All 12 boot-time CompiledAppIR invariants (IR-INV-01..12) verified.',
        fix: 'No action needed.',
      },
      {
        code: 'AX_DI_SCOPE_OK',
        severity: 'pass',
        group: 'di',
        message: 'Zero request-scoped providers leaked into singleton services.',
        fix: 'No action needed.',
      },
    ],
  },
};

interface SchemaEntry {
  readonly id: string;
  readonly group: Exclude<SchemaGroup, 'all'>;
  readonly producer: string;
  readonly purpose: string;
}

const EMITTED_SCHEMAS: readonly SchemaEntry[] = [
  { id: 'nextrush.cli.v1', group: 'core', producer: 'all commands', purpose: 'Top-level JSON envelope (ok, command, data, next).' },
  { id: 'nextrush.error.v1', group: 'core', producer: 'all failures', purpose: 'Structured error envelope with stable code, status, and fix.' },
  { id: 'nextrush.project.v1', group: 'core', producer: 'agent-init', purpose: 'Workspace entry, commands, conventions, and verification loop.' },
  { id: 'nextrush.capability.v1', group: 'core', producer: 'docs / search', purpose: 'Machine-readable capability contract metadata.' },
  { id: 'nextrush.model.v1', group: 'introspection', producer: 'inspect / context / tree', purpose: 'Canonical ApplicationModel with routes, mounts, DI, and hashes.' },
  { id: 'nextrush.explain.v1', group: 'introspection', producer: 'explain', purpose: 'Step-by-step route match, param constraints, and stage effects.' },
  { id: 'nextrush.compiler-report.v1', group: 'introspection', producer: 'inspect --ir', purpose: 'CompiledAppIR tiers, invariants, and skipped-optimization codes.' },
  { id: 'nextrush.doctor.v1', group: 'diagnostics', producer: 'doctor', purpose: 'Flat diagnostic findings list for app and workspace checks.' },
  { id: 'nextrush.doctor.v2', group: 'diagnostics', producer: 'doctor --format grouped', purpose: 'Grouped findings with severity counts and ratchet comparison.' },
  { id: 'nextrush.matrix.v1', group: 'diagnostics', producer: 'matrix()', purpose: 'Per-route AuthN, AuthZ, validation, rate-limit, and effect matrix.' },
  { id: 'nextrush.agent-report.v2', group: 'diagnostics', producer: 'context / snapshot', purpose: 'Compact agent-ready summary combining topology and health.' },
  { id: 'nextrush.trace.v1', group: 'probes', producer: 'request --trace', purpose: 'In-memory request execution trace with per-stage timings.' },
  { id: 'nextrush.batch.v1', group: 'probes', producer: 'batch', purpose: 'Multi-step HTTP assertion run with shared CookieJar.' },
  { id: 'nextrush.diff.v1', group: 'gate', producer: 'diff --base', purpose: 'Live git-worktree comparison of routes, middleware, and checks.' },
  { id: 'nextrush.model-diff.v1', group: 'gate', producer: 'diffModels()', purpose: 'Structural route and hash diff between two ApplicationModels.' },
  { id: 'nextrush.receipt.v1', group: 'gate', producer: 'check', purpose: 'Unified CI verification receipt across doctor, diff, batch, bench.' },
  { id: 'nextrush.benchmark.v1', group: 'benchmark', producer: 'benchmark', purpose: 'Statistical latency, throughput, and memory probe report.' },
  { id: 'nextrush.benchmark-diff.v1', group: 'benchmark', producer: 'benchmark --baseline', purpose: 'Comparability-checked performance delta with verdict.' },
  { id: 'nextrush.benchmark-matrix.v1', group: 'benchmark', producer: 'benchmark --runtime all', purpose: 'Cross-runtime benchmark comparison matrix.' },
];

export function AxSystemVisualizer() {
  const [tab, setTab] = useState<ExplorerTab>('pipeline');
  const [stageIdx, setStageIdx] = useState(0);
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>('all');
  const [doctorProfile, setDoctorProfile] = useState<DoctorProfile>('strict-api');
  const [schemaGroup, setSchemaGroup] = useState<SchemaGroup>('all');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const activeStage = PIPELINE_STAGES[stageIdx] ?? PIPELINE_STAGES[0]!;
  const activeDoctor = DOCTOR_PROFILES[doctorProfile];

  const filteredMatrix = MATRIX_ROWS.filter((row) => {
    if (matrixFilter === 'all') return true;
    if (matrixFilter === 'protected') return row.authn || row.authz;
    if (matrixFilter === 'public') return row.policy === 'public';
    return row.unauthMutation === true;
  });

  const filteredSchemas = EMITTED_SCHEMAS.filter(
    (entry) => schemaGroup === 'all' || entry.group === schemaGroup
  );

  const copyCommand = (cmd: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1500);
    }
  };

  return (
    <div className="not-prose my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card">
      {/* Header & Top-level mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fd-border bg-fd-muted/30 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-fd-primary/15 text-fd-primary">
            <Layers className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-semibold text-fd-foreground">NextRush AX Architecture Explorer</p>
            <p className="text-xs text-fd-muted-foreground">
              Interactive tour of @nextrush/ax + @nextrush/dev — 21 commands, 19 schemas, zero port binding
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1 rounded-lg border border-fd-border bg-fd-background p-1" role="tablist" aria-label="AX Explorer Views">
          {(
            [
              { id: 'pipeline', label: 'How AX Works', icon: Play },
              { id: 'matrix', label: 'Security Matrix', icon: Lock },
              { id: 'doctor', label: 'Doctor Profiles', icon: ShieldCheck },
              { id: 'schemas', label: '19 JSON Schemas', icon: FileJson2 },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-fd-primary text-fd-primary-foreground shadow-sm'
                    : 'text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: PIPELINE */}
      {tab === 'pipeline' ? (
        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {PIPELINE_STAGES.map((stage, idx) => {
              const active = idx === stageIdx;
              return (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => setStageIdx(idx)}
                  className={`cursor-pointer rounded-lg border p-3 text-left transition-all ${
                    active
                      ? 'border-fd-primary bg-fd-primary/10 ring-1 ring-fd-primary/40'
                      : 'border-fd-border bg-fd-background hover:border-fd-foreground/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-fd-primary">{stage.step}</span>
                    <span className="rounded bg-fd-muted px-1.5 py-0.5 font-mono text-[10px] text-fd-muted-foreground">
                      {stage.badge}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs font-semibold text-fd-foreground">{stage.title}</p>
                  <p className="mt-0.5 truncate font-mono text-[10px] text-fd-muted-foreground">{stage.owner}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="flex flex-col justify-between rounded-lg border border-fd-border bg-fd-background p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-fd-foreground">
                    {activeStage.step}. {activeStage.title}
                  </h4>
                  <span className="rounded-full border border-fd-border px-2 py-0.5 font-mono text-[11px] text-fd-muted-foreground">
                    {activeStage.owner}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-fd-muted-foreground">{activeStage.summary}</p>
                <ul className="mt-3 space-y-1.5">
                  {activeStage.bullets.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2 text-xs text-fd-foreground">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fd-primary" aria-hidden="true" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 rounded-md border border-fd-border bg-fd-muted/40 px-3 py-2 font-mono text-xs">
                <span className="flex items-center gap-2 truncate text-fd-foreground">
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-fd-primary" aria-hidden="true" />
                  <span className="truncate">{activeStage.command}</span>
                </span>
                <button
                  type="button"
                  onClick={() => copyCommand(activeStage.command)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-fd-border bg-fd-background px-2 py-0.5 text-[11px] text-fd-muted-foreground hover:text-fd-foreground"
                >
                  {copiedCmd === activeStage.command ? (
                    <>
                      <Check className="h-3 w-3 text-fd-primary" aria-hidden="true" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" /> Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-fd-border bg-neutral-950 text-neutral-100">
              <div className="flex items-center justify-between border-b border-neutral-800 px-3 py-2 font-mono text-[11px] text-neutral-400">
                <span>stdout · nextrush.cli.v1 JSON</span>
                <span>exit 0</span>
              </div>
              <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-neutral-200">
                <code>{activeStage.snippet}</code>
              </pre>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 2: SECURITY MATRIX */}
      {tab === 'matrix' ? (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-fd-muted-foreground">
              Live output of <code className="rounded bg-fd-muted px-1 py-0.5 font-mono text-fd-foreground">matrix(app)</code> (<code className="font-mono">nextrush.matrix.v1</code>) derived directly from <code className="font-mono">StageEffects</code> bitmasks:
            </p>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'all', label: 'All (5)' },
                  { id: 'protected', label: 'Protected (3)' },
                  { id: 'public', label: 'Public (2)' },
                  { id: 'unauth-mutation', label: 'Unauth Mutations (1)' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMatrixFilter(f.id)}
                  className={`cursor-pointer rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                    matrixFilter === f.id
                      ? 'border-fd-primary bg-fd-primary/15 text-fd-primary'
                      : 'border-fd-border bg-fd-background text-fd-muted-foreground hover:text-fd-foreground'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-fd-border">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-fd-border bg-fd-muted/40 font-mono text-[11px] text-fd-muted-foreground">
                <tr>
                  <th className="whitespace-nowrap px-2.5 py-2">Route</th>
                  <th className="whitespace-nowrap px-2.5 py-2">Policy</th>
                  <th className="whitespace-nowrap px-2 py-2 text-center">AuthN</th>
                  <th className="whitespace-nowrap px-2 py-2 text-center">AuthZ</th>
                  <th className="whitespace-nowrap px-2 py-2 text-center">Val</th>
                  <th className="whitespace-nowrap px-2 py-2 text-center">RL</th>
                  <th className="whitespace-nowrap px-2.5 py-2">Effects</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-fd-border bg-fd-background">
                {filteredMatrix.map((row) => (
                  <tr
                    key={`${row.method}:${row.path}`}
                    className={row.unauthMutation ? 'bg-destructive/10' : undefined}
                  >
                    <td className="whitespace-nowrap px-2.5 py-2 font-mono font-medium text-fd-foreground">
                      <span className="mr-1.5 inline-block rounded bg-fd-muted px-1.5 py-0.5 text-[10px]">
                        {row.method}
                      </span>
                      {row.path}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[11px]">
                      {row.unauthMutation ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-destructive">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          unprotected!
                        </span>
                      ) : (
                        <span className="text-fd-muted-foreground">{row.policy}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-center font-mono">{row.authn ? 'yes' : '—'}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-center font-mono">{row.authz ? 'yes' : '—'}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-center font-mono">{row.validated ? 'yes' : '—'}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-center font-mono">{row.rateLimit ? 'yes' : '—'}</td>
                    <td className="px-2.5 py-2">
                      <div className="flex flex-nowrap gap-1">
                        {row.effects.length > 0 ? (
                          row.effects.map((eff) => (
                            <span
                              key={eff}
                              className="whitespace-nowrap rounded border border-fd-border bg-fd-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-fd-foreground"
                            >
                              {eff}
                            </span>
                          ))
                        ) : (
                          <span className="font-mono text-[10px] text-fd-muted-foreground">NONE</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* TAB 3: DOCTOR PROFILES & RATCHET */}
      {tab === 'doctor' ? (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(['strict-api', 'public-webhook', 'internal-service'] as const).map((profile) => (
                <button
                  key={profile}
                  type="button"
                  onClick={() => setDoctorProfile(profile)}
                  className={`cursor-pointer rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                    doctorProfile === profile
                      ? 'border-fd-primary bg-fd-primary/15 text-fd-primary'
                      : 'border-fd-border bg-fd-background text-fd-muted-foreground hover:text-fd-foreground'
                  }`}
                >
                  --profile {profile}
                </button>
              ))}
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-fd-muted-foreground">
              <GitCompare className="h-3.5 w-3.5 text-fd-primary" aria-hidden="true" />
              Ratchet: failOn = error | new-warning | warning
            </span>
          </div>

          <p className="text-xs text-fd-muted-foreground">{activeDoctor.summary}</p>

          <div className="space-y-2">
            {activeDoctor.findings.map((finding) => (
              <div
                key={finding.code}
                className="rounded-lg border border-fd-border bg-fd-background p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                        finding.severity === 'error'
                          ? 'bg-destructive/15 text-destructive'
                          : finding.severity === 'warn'
                            ? 'bg-fd-primary/15 text-fd-primary'
                            : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {finding.severity}
                    </span>
                    <span className="font-mono text-xs font-semibold text-fd-foreground">{finding.code}</span>
                  </div>
                  <span className="rounded bg-fd-muted px-1.5 py-0.5 font-mono text-[10px] text-fd-muted-foreground">
                    group: {finding.group}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-fd-foreground">{finding.message}</p>
                <p className="mt-1 font-mono text-[11px] text-fd-muted-foreground">fix: {finding.fix}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB 4: ALL 19 JSON SCHEMAS */}
      {tab === 'schemas' ? (
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-fd-muted-foreground">
              Every schema registered in <code className="font-mono text-fd-foreground">nextrush schema</code> (<code className="font-mono">packages/dev/src/commands/ax-static.ts</code>):
            </p>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'all', label: 'All (19)' },
                  { id: 'core', label: 'Core (4)' },
                  { id: 'introspection', label: 'Introspection (3)' },
                  { id: 'diagnostics', label: 'Diagnostics (4)' },
                  { id: 'probes', label: 'Probes (2)' },
                  { id: 'gate', label: 'Diff & Gate (3)' },
                  { id: 'benchmark', label: 'Benchmarks (3)' },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSchemaGroup(g.id)}
                  className={`cursor-pointer rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                    schemaGroup === g.id
                      ? 'border-fd-primary bg-fd-primary/15 text-fd-primary'
                      : 'border-fd-border bg-fd-background text-fd-muted-foreground hover:text-fd-foreground'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredSchemas.map((entry) => (
              <div
                key={entry.id}
                className="rounded-lg border border-fd-border bg-fd-background p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <code className="font-mono text-xs font-semibold text-fd-primary">{entry.id}</code>
                  <span className="rounded bg-fd-muted px-1.5 py-0.5 font-mono text-[10px] text-fd-muted-foreground">
                    {entry.producer}
                  </span>
                </div>
                <p className="mt-1 text-xs text-fd-muted-foreground">{entry.purpose}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

'use client';

import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  Layers,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';

type StudioTab = 'simulator' | 'invariants';
type ScenarioId = 'lean-get' | 'auth-post' | 'inv08-body-before-auth' | 'inv01-filter-order' | 'inv06-schema-drift';
type InvariantCategory = 'all' | 'structure' | 'dispatch' | 'security' | 'sealing';

interface StagePill {
  readonly name: string;
  readonly kind: string;
  readonly effect?: string;
  readonly state: 'ok' | 'pruned' | 'fault' | 'blocked';
  readonly note?: string;
}

interface ScenarioDef {
  readonly id: ScenarioId;
  readonly label: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly tone: 'ok' | 'err' | 'warn';
  readonly verdict: string;
  readonly tier: string;
  readonly dispatchPath: string;
  readonly failStepIndex: number | null;
  readonly code: string;
  readonly invariant: string;
  readonly explanation: string;
  readonly snippet: string;
  readonly stages: readonly StagePill[];
  readonly outputJson: string;
}

interface InvariantDetail {
  readonly id: string;
  readonly title: string;
  readonly category: Exclude<InvariantCategory, 'all'>;
  readonly severity: 'Security' | 'Correctness' | 'Runtime Safety';
  readonly owner: string;
  readonly errorCode: string;
  readonly rule: string;
  readonly prevents: string;
}

const COMPILER_STEPS = [
  { id: 'register', title: '1. Register', file: 'application.ts', desc: 'Collect routes, middleware & @Module controllers' },
  { id: 'lower', title: '2. Lower IR', file: 'compile-app.ts', desc: 'Merge pre-stages, classify RouteCaps & tiers' },
  { id: 'verify-pre', title: '3. Verify (pre)', file: 'ir-verify-fast.ts', desc: 'Enforce IR-INV-01..12 before observers run' },
  { id: 'specialize', title: '4. Specialize', file: 'dispatch-plan.ts', desc: 'Prune skipOnBodyless, build slotsById & static maps' },
  { id: 'seal', title: '5. Seal & Boot', file: 'ir-verify-fast.ts', desc: 'Deep Object.freeze() + final check before socket bind' },
] as const;

const SCENARIOS: readonly ScenarioDef[] = [
  {
    id: 'lean-get',
    label: 'GET /health (Lean)',
    method: 'GET',
    path: '/health',
    tone: 'ok',
    verdict: '12 / 12 passed · route-first-lean',
    tier: 'route-first-lean',
    dispatchPath: 'directStaticGet.get("/health") -> sync handler (0 closures)',
    failStepIndex: null,
    code: 'BOOT_OK',
    invariant: 'IR-INV-01..12',
    explanation:
      'Because GET is bodyless, compileApp() prunes json() (skipOnBodyless: true) at boot. With zero remaining pre-stages, zero onion wrappers, and no telemetry, the route lowers into the O(1) directStaticGet map with syncDispatchSafe: true.',
    snippet: `app.use(json()); // tagged skipOnBodyless: true
app.get('/health', (ctx) => ctx.json({ ok: true }));`,
    stages: [
      { name: 'json()', kind: 'BODY (3)', effect: 'READS_BODY', state: 'pruned', note: 'Pruned at boot (GET is bodyless)' },
      { name: 'healthHandler', kind: 'HANDLER (5)', state: 'ok', note: 'Direct static GET fastpath' },
    ],
    outputJson: `{
  "status": "CompiledApp sealed",
  "irSchemaVersion": 2,
  "executionTier": "route-first-lean",
  "syncDispatchSafe": true,
  "loweringFlags": ["SAFE_ROUTE_FIRST", "INLINE_JSON_BODY"],
  "dispatchTable": "directStaticGet['/health']",
  "perRequestClosures": 0
}`,
  },
  {
    id: 'auth-post',
    label: 'POST /orders (Protected)',
    method: 'POST',
    path: '/v1/orders',
    tone: 'ok',
    verdict: '12 / 12 passed · tier1-direct',
    tier: 'tier1-direct',
    dispatchPath: 'slotsById[route.id] -> unrolled sequential stage runner',
    failStepIndex: null,
    code: 'BOOT_OK',
    invariant: 'IR-INV-01..12',
    explanation:
      'Authentication (ENFORCES_AUTHN) runs before Authorization (ENFORCES_AUTHZ), and both run before json() (READS_BODY) and schema validation (VALIDATES_INPUT). StageKind increases monotonically (2 -> 2 -> 3 -> 4 -> 5), so boot seals a flat tier1-direct executor with zero onion wrapper tax.',
    snippet: `app.post('/v1/orders',
  auth.authenticate(), // GUARD · ENFORCES_AUTHN (0x02)
  auth.requireRole('admin'), // GUARD · ENFORCES_AUTHZ (0x04)
  json({ maxSize: '1mb' }), // BODY · READS_BODY (0x40)
  validate({ body: OrderSchema }), // VALIDATE · VALIDATES_INPUT (0x08)
  createOrderHandler // HANDLER (5)
);`,
    stages: [
      { name: 'authenticate()', kind: 'GUARD (2)', effect: 'ENFORCES_AUTHN', state: 'ok' },
      { name: 'requireRole()', kind: 'GUARD (2)', effect: 'ENFORCES_AUTHZ', state: 'ok' },
      { name: 'json()', kind: 'BODY (3)', effect: 'READS_BODY', state: 'ok' },
      { name: 'validate()', kind: 'VALIDATE (4)', effect: 'VALIDATES_INPUT', state: 'ok' },
      { name: 'createOrder', kind: 'HANDLER (5)', state: 'ok' },
    ],
    outputJson: `{
  "status": "CompiledApp sealed",
  "irSchemaVersion": 2,
  "executionTier": "tier1-direct",
  "authPolicy": "authorized",
  "securityCapabilities": ["authn", "authz", "body-limit"],
  "invariantsPassed": "12 / 12"
}`,
  },
  {
    id: 'inv08-body-before-auth',
    label: 'Break IR-INV-08 (Authz/Body)',
    method: 'POST',
    path: '/v1/orders',
    tone: 'err',
    verdict: 'Boot aborted at Verify (pre)',
    tier: 'BLOCKED',
    dispatchPath: 'Server never opens a socket',
    failStepIndex: 2,
    code: 'NR_IR_INVARIANT_VIOLATION',
    invariant: 'IR-INV-08',
    explanation:
      'A misordered middleware chain placed ENFORCES_AUTHZ before ENFORCES_AUTHN (or pushed READS_BODY ahead of a security gate). verifyStageList() tracks seenAn / seenAz and StageEffects bitmasks, immediately halting startup before untrusted traffic can hit the route.',
    snippet: `// Unsafe wiring: authz runs before authn!
app.post('/v1/orders',
  auth.requireRole('admin'), // ENFORCES_AUTHZ before ENFORCES_AUTHN!
  auth.authenticate(),       // Too late -> IR-INV-08 trips
  createOrderHandler
);`,
    stages: [
      { name: 'requireRole()', kind: 'GUARD (2)', effect: 'ENFORCES_AUTHZ', state: 'fault', note: 'Seen before ENFORCES_AUTHN' },
      { name: 'authenticate()', kind: 'GUARD (2)', effect: 'ENFORCES_AUTHN', state: 'fault', note: 'Violates IR-INV-08' },
      { name: 'createOrder', kind: 'HANDLER (5)', state: 'blocked', note: 'Never compiled' },
    ],
    outputJson: `{
  "schema": "nextrush.error.v1",
  "code": "NR_IR_INVARIANT_VIOLATION",
  "status": 500,
  "message": "IR-INV-08: POST /v1/orders",
  "details": { "invariant": "IR-INV-08" },
  "fix": "Preserve IR invariants."
}`,
  },
  {
    id: 'inv01-filter-order',
    label: 'Break IR-INV-01 (Stage Order)',
    method: 'POST',
    path: '/v1/billing',
    tone: 'err',
    verdict: 'Boot aborted at Verify (pre)',
    tier: 'BLOCKED',
    dispatchPath: 'Server never opens a socket',
    failStepIndex: 2,
    code: 'NR_IR_INVARIANT_VIOLATION',
    invariant: 'IR-INV-01',
    explanation:
      'Non-ONION/AFTER stages must follow monotonic StageKind order (BEFORE=1 -> GUARD=2 -> BODY=3 -> VALIDATE=4 -> HANDLER=5 -> FILTER=7), and every route must have exactly one HANDLER. Placing a FILTER before HANDLER or running BODY after HANDLER aborts boot under IR-INV-01.',
    snippet: `// Broken custom pass puts FILTER (7) before HANDLER (5)
stages: [
  { kind: StageKind.FILTER, fn: billingFilter },  // kind 7 before kind 5!
  { kind: StageKind.HANDLER, fn: chargeCard },
]`,
    stages: [
      { name: 'billingFilter', kind: 'FILTER (7)', state: 'fault', note: 'FILTER cannot precede HANDLER' },
      { name: 'chargeCard', kind: 'HANDLER (5)', state: 'blocked', note: 'Monotonic kind order broken' },
    ],
    outputJson: `{
  "schema": "nextrush.error.v1",
  "code": "NR_IR_INVARIANT_VIOLATION",
  "status": 500,
  "message": "IR-INV-01: POST /v1/billing",
  "details": { "invariant": "IR-INV-01" },
  "fix": "Preserve IR invariants."
}`,
  },
  {
    id: 'inv06-schema-drift',
    label: 'Break IR-INV-06 (Schema Drift)',
    method: 'GET',
    path: '/v1/users/:id',
    tone: 'warn',
    verdict: 'Boot aborted at Specialize / Seal',
    tier: 'BLOCKED',
    dispatchPath: 'Incompatible compiler pass rejected',
    failStepIndex: 3,
    code: 'NR_IR_SCHEMA_MISMATCH',
    invariant: 'IR-INV-06',
    explanation:
      'Every CompiledAppIR carries irSchemaVersion: 2 (CURRENT_IR_SCHEMA_VERSION). If an outdated compiler plugin or pass returns a freshly constructed object without preserving irSchemaVersion, assertIrSchema() rejects it cleanly instead of running with half-migrated fields.',
    snippet: `// Outdated transform forgets to preserve irSchemaVersion
return {
  irSchemaVersion: 1, // expected CURRENT_IR_SCHEMA_VERSION (2)
  routes: ir.routes,
};`,
    stages: [
      { name: 'plan-builder', kind: 'IR v2', state: 'ok' },
      { name: 'legacyPass()', kind: 'IR v1', state: 'fault', note: 'Schema version downgraded' },
      { name: 'assertIrSchema', kind: 'SEAL GATE', state: 'blocked', note: 'Throws NR_IR_SCHEMA_MISMATCH' },
    ],
    outputJson: `{
  "schema": "nextrush.error.v1",
  "code": "NR_IR_SCHEMA_MISMATCH",
  "status": 500,
  "message": "IR schema version mismatch: expected 2, received 1",
  "fix": "Preserve irSchemaVersion: 2."
}`,
  },
];

const ALL_INVARIANTS: readonly InvariantDetail[] = [
  {
    id: 'IR-INV-01',
    title: 'Stage & route structural uniqueness',
    category: 'structure',
    severity: 'Correctness',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Every stage must have a valid StageKind (0..7) and function handler; no duplicate StageIR objects; monotonic kind order; FILTER cannot precede HANDLER; every route has exactly 1 HANDLER; unique route.id and unique normalized method + pattern keys.',
    prevents: 'Duplicate route shadowing, missing handlers, silent double-execution of the same stage reference, and misordered error filters that never catch handler throws.',
  },
  {
    id: 'IR-INV-02',
    title: 'Route parameter & segment alignment',
    category: 'structure',
    severity: 'Correctness',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Every CompiledRouteParam.segmentIndex must fall within staticSegments.length, and non-wildcard param slots must correspond to a null placeholder in staticSegments.',
    prevents: 'Out-of-bounds parameter extraction, corrupted ctx.params maps, or silent mismatch between trie matching and typed parameter constraints (:id<int>, :id<uuid>).',
  },
  {
    id: 'IR-INV-03',
    title: 'RouteCaps bitmask & executionTier parity',
    category: 'structure',
    severity: 'Runtime Safety',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Validates RouteCaps bitmask (0x00..0x07) and executionTier name; forces tier1-onion whenever HAS_ONION_WRAPPER is set; forbids any onion stage on a route-first-lean route.',
    prevents: 'Running an onion middleware (expecting await next() post-processing) inside a lean unrolled executor that would silently drop its after-handler logic.',
  },
  {
    id: 'IR-INV-04',
    title: 'Allow header completeness on ANY routes',
    category: 'structure',
    severity: 'Correctness',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Whenever route.isAnyMethod === true, route.allowHeader must be non-empty.',
    prevents: 'Malformed HTTP 405 Method Not Allowed or OPTIONS responses missing a valid Allow header on catch-all method routes.',
  },
  {
    id: 'IR-INV-05',
    title: 'syncDispatchSafe isolation guard',
    category: 'dispatch',
    severity: 'Runtime Safety',
    owner: 'plan-builder.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Forbids syncDispatchSafe: true whenever telemetry or a global fallback stage is active.',
    prevents: 'Synchronous fastpath dispatch bypassing telemetry span finalization or skipping registered global fallback handlers on unmatched routes.',
  },
  {
    id: 'IR-INV-06',
    title: 'IR schema version lock',
    category: 'sealing',
    severity: 'Correctness',
    owner: 'ir-schema.ts',
    errorCode: 'NR_IR_SCHEMA_MISMATCH',
    rule: 'CompiledAppIR.irSchemaVersion must strictly equal CURRENT_IR_SCHEMA_VERSION (2) before and after every compiler pass.',
    prevents: 'Stale third-party compiler plugins mutating IR with an older contract shape and causing undefined runtime behavior.',
  },
  {
    id: 'IR-INV-07',
    title: 'Unambiguous mount guard ownership',
    category: 'dispatch',
    severity: 'Security',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'When two or more mounted guard segments exist, resolveRouteOwner() must never return ambiguous ownership (-2) for any route.',
    prevents: 'Overlapping sub-router mounts silently skipping or double-running prefix-scoped authentication and rate-limit guards.',
  },
  {
    id: 'IR-INV-08',
    title: 'Security chain, bitmask & authPolicy integrity',
    category: 'security',
    severity: 'Security',
    owner: 'ir-verify-fast.ts / plan-builder.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Blocks ENFORCES_AUTHZ before ENFORCES_AUTHN; blocks security effects after HANDLER; enforces StageEffects parity with classifyStageEffects(fn); forbids skipOnBodyless on GUARD/HANDLER/auth stages; rejects getter/setter traps on metadata/authPolicy; blocks passes from dropping security stages or swapping route.handler.',
    prevents: 'Auth bypasses, unauthenticated DoS body parsing, prototype/getter TOCTOU traps in authPolicy, and malicious or buggy plugins silently stripping security guards.',
  },
  {
    id: 'IR-INV-09',
    title: 'Mount prefix containment',
    category: 'dispatch',
    severity: 'Security',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Every route with a non-root mountPrefix must have a pattern equal to that prefix or starting with `${prefix}/` (respecting caseSensitive).',
    prevents: 'Path escape bugs where a route mounted under /admin registers outside its mount boundary and evades /admin guard middleware.',
  },
  {
    id: 'IR-INV-10',
    title: 'Telemetry opt-out parity',
    category: 'sealing',
    severity: 'Runtime Safety',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Rejects any route whose metadata.trace === false while RouteCaps.HAS_TELEMETRY is still set.',
    prevents: 'Sensitive endpoints (such as secret health checks or high-volume internal probes) leaking traces after explicitly opting out via trace: false.',
  },
  {
    id: 'IR-INV-11',
    title: 'Acyclic metadata graph',
    category: 'sealing',
    severity: 'Runtime Safety',
    owner: 'ir-verify-fast.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'Every route and stage metadata tree (objects, arrays, Maps, Sets) is walked by createMetaCycleChecker() and rejected if any circular reference exists.',
    prevents: 'Infinite recursion crashes during OpenAPI schema emission, @nextrush/ax JSON serialization, and deep freeze cloning at boot.',
  },
  {
    id: 'IR-INV-12',
    title: 'Global stack & fallback parity',
    category: 'dispatch',
    severity: 'Correctness',
    owner: 'plan-builder.ts',
    errorCode: 'NR_IR_INVARIANT_VIOLATION',
    rule: 'hasGlobalFallback must match fallbackStages.length > 0, and every compiled route pre-stage prefix must match the sealed GlobalStackModel.',
    prevents: 'Silent drift between the global middleware stack declared on Application and the actual pre-stages baked into per-route executors.',
  },
];

const CATEGORY_TABS: readonly { id: InvariantCategory; label: string }[] = [
  { id: 'all', label: 'All (12)' },
  { id: 'structure', label: 'Structure (01–04)' },
  { id: 'security', label: 'Security (08)' },
  { id: 'dispatch', label: 'Dispatch & Mounts (05, 07, 09, 12)' },
  { id: 'sealing', label: 'Schema & Sealing (06, 10, 11)' },
];

export function IrCompilerVisualizer() {
  const [tab, setTab] = useState<StudioTab>('simulator');
  const [scenarioId, setScenarioId] = useState<ScenarioId>('lean-get');
  const [invCategory, setInvCategory] = useState<InvariantCategory>('all');
  const [selectedInvId, setSelectedInvId] = useState<string>('IR-INV-08');

  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? SCENARIOS[0];
  const isHealthy = scenario.failStepIndex === null;

  const visibleInvariants =
    invCategory === 'all'
      ? ALL_INVARIANTS
      : ALL_INVARIANTS.filter((item) => item.category === invCategory);

  const selectedInv =
    visibleInvariants.find((item) => item.id === selectedInvId) ??
    visibleInvariants[0] ??
    ALL_INVARIANTS[0];

  return (
    <div className="not-prose my-8 overflow-hidden rounded-2xl border border-fd-border bg-fd-card shadow-[0_8px_30px_-14px_color-mix(in_srgb,var(--color-fd-foreground)_16%,transparent)]">
      {/* Studio Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fd-border bg-fd-secondary/45 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 items-center justify-center rounded-lg border border-fd-primary/30 bg-fd-primary/10 text-fd-primary">
            <Cpu className="size-4" aria-hidden />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-fd-foreground">
              NextRush v5 IR Compiler Studio
            </p>
            <p className="text-[11px] text-fd-muted-foreground">
              Source-verified against packages/core/src/compiler &amp; @nextrush/stage-meta
            </p>
          </div>
        </div>

        <div
          className="inline-flex rounded-xl border border-fd-border bg-fd-background p-1"
          role="tablist"
          aria-label="IR Compiler Studio Views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'simulator'}
            onClick={() => setTab('simulator')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'simulator'
                ? 'bg-fd-foreground text-fd-background shadow-xs'
                : 'text-fd-muted-foreground hover:text-fd-foreground'
            }`}
          >
            <Play className="size-3.5" aria-hidden />
            Boot &amp; Request Simulator
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'invariants'}
            onClick={() => setTab('invariants')}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'invariants'
                ? 'bg-fd-foreground text-fd-background shadow-xs'
                : 'text-fd-muted-foreground hover:text-fd-foreground'
            }`}
          >
            <Lock className="size-3.5" aria-hidden />
            All 12 Invariants (IR-INV-01..12)
          </button>
        </div>
      </div>

      {tab === 'simulator' ? (
        <div className="p-5 sm:p-6">
          {/* Scenario Selector */}
          <div className="mb-5 flex flex-wrap items-center gap-2">
            {SCENARIOS.map((item) => {
              const active = item.id === scenarioId;
              const toneClass =
                item.tone === 'ok'
                  ? active
                    ? 'border-emerald-500/50 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-fd-border bg-fd-background text-fd-muted-foreground hover:border-fd-foreground/30 hover:text-fd-foreground'
                  : item.tone === 'warn'
                    ? active
                      ? 'border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                      : 'border-fd-border bg-fd-background text-fd-muted-foreground hover:border-fd-foreground/30 hover:text-fd-foreground'
                    : active
                      ? 'border-rose-500/50 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                      : 'border-fd-border bg-fd-background text-fd-muted-foreground hover:border-fd-foreground/30 hover:text-fd-foreground';

              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setScenarioId(item.id)}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${toneClass}`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* 5-Stage Compiler Pipeline */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {COMPILER_STEPS.map((step, idx) => {
              const failed = scenario.failStepIndex === idx;
              const skipped = scenario.failStepIndex !== null && idx > scenario.failStepIndex;
              const passed = scenario.failStepIndex === null || idx < scenario.failStepIndex;

              const cardTone = failed
                ? 'border-rose-500/60 bg-rose-500/10'
                : passed
                  ? 'border-emerald-500/35 bg-emerald-500/[0.04]'
                  : 'border-fd-border/70 bg-fd-secondary/25 opacity-55';

              return (
                <div key={step.id} className="flex items-center gap-2">
                  <div className={`flex h-full min-w-0 flex-1 flex-col rounded-xl border p-3.5 transition-colors ${cardTone}`}>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-fd-foreground">{step.title}</span>
                      {failed ? (
                        <XCircle className="size-4 shrink-0 text-rose-500" aria-hidden />
                      ) : passed ? (
                        <CheckCircle2 className="size-4 shrink-0 text-emerald-500" aria-hidden />
                      ) : null}
                    </div>
                    <span className="truncate font-mono text-[11px] font-medium text-fd-primary">
                      {step.file}
                    </span>
                    <p className="mt-1.5 text-xs leading-snug text-fd-muted-foreground">
                      {failed ? 'Halted at boot gate' : skipped ? 'Skipped (boot aborted)' : step.desc}
                    </p>
                  </div>
                  {idx < COMPILER_STEPS.length - 1 ? (
                    <ArrowRight className="hidden size-3.5 shrink-0 text-fd-muted-foreground/60 lg:block" aria-hidden />
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Stage Chain (StageKind + StageEffects bitmask visualization) */}
          <div className="mt-5 rounded-xl border border-fd-border bg-fd-background p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="size-4 text-fd-primary" aria-hidden />
                <span className="text-xs font-bold uppercase tracking-wider text-fd-foreground">
                  Lowered Stage Chain
                </span>
                <span className="rounded-md bg-fd-secondary px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-foreground">
                  {scenario.method} {scenario.path}
                </span>
              </div>
              <span className="font-mono text-xs font-semibold text-fd-muted-foreground">
                Tier: <span className={isHealthy ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{scenario.tier}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {scenario.stages.map((st, index) => {
                const stTone =
                  st.state === 'ok'
                    ? 'border-emerald-500/35 bg-fd-card'
                    : st.state === 'pruned'
                      ? 'border-dashed border-fd-border bg-fd-secondary/35 opacity-70'
                      : st.state === 'fault'
                        ? 'border-rose-500/60 bg-rose-500/10'
                        : 'border-fd-border/70 bg-fd-secondary/30 opacity-55';

                return (
                  <div key={`${st.name}-${index}`} className="flex items-center gap-2.5">
                    <div className={`rounded-lg border px-3 py-2 ${stTone}`}>
                      <div className="flex items-center gap-2">
                        <span className={`font-mono text-xs font-bold ${st.state === 'pruned' ? 'line-through text-fd-muted-foreground' : 'text-fd-foreground'}`}>
                          {st.name}
                        </span>
                        <span className="rounded bg-fd-secondary px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fd-muted-foreground">
                          {st.kind}
                        </span>
                      </div>
                      {st.effect ? (
                        <div className="mt-1 font-mono text-[10px] font-semibold text-fd-primary">
                          StageEffects.{st.effect}
                        </div>
                      ) : null}
                      {st.note ? (
                        <div className="mt-1 text-[11px] text-fd-muted-foreground">{st.note}</div>
                      ) : null}
                    </div>
                    {index < scenario.stages.length - 1 ? (
                      <ArrowRight className="size-3.5 shrink-0 text-fd-muted-foreground/60" aria-hidden />
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Code + Explanation + Compiler Output */}
          <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="flex flex-col justify-between rounded-xl border border-fd-border bg-fd-background p-4 lg:col-span-7">
              <div>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {isHealthy ? (
                    <ShieldCheck className="size-4 text-emerald-500" aria-hidden />
                  ) : (
                    <ShieldAlert className="size-4 text-rose-500" aria-hidden />
                  )}
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                      isHealthy
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {scenario.code}
                  </span>
                  <span className="font-mono text-xs text-fd-muted-foreground">{scenario.verdict}</span>
                </div>

                <p className="text-sm leading-relaxed text-fd-foreground/90">{scenario.explanation}</p>

                <pre className="mt-3.5 overflow-x-auto rounded-lg border border-fd-border bg-fd-secondary/45 p-3 font-mono text-xs leading-relaxed text-fd-foreground">
                  <code>{scenario.snippet}</code>
                </pre>
              </div>

              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-fd-border/75 pt-3 text-xs">
                <span className="font-mono text-fd-muted-foreground">
                  Hot path: <span className="font-semibold text-fd-foreground">{scenario.dispatchPath}</span>
                </span>
                <span className="font-mono text-fd-muted-foreground">
                  Gate: <span className="font-semibold text-fd-primary">{scenario.invariant}</span>
                </span>
              </div>
            </div>

            <div className="flex flex-col overflow-hidden rounded-xl border border-fd-border bg-zinc-950 text-neutral-100 lg:col-span-5">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-neutral-300">
                  <Terminal className="size-3.5 text-fd-primary" aria-hidden />
                  {isHealthy ? 'Sealed CompiledApp Plan' : 'Thrown NextRushError Envelope'}
                </span>
                <span className="font-mono text-[10px] text-neutral-400">boot-time</span>
              </div>
              <pre className="m-0 flex-1 overflow-x-auto p-4 font-mono text-xs leading-relaxed text-neutral-200">
                <code>{scenario.outputJson}</code>
              </pre>
            </div>
          </div>
        </div>
      ) : (
        /* Tab 2: All 12 Invariants Explorer */
        <div className="p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-center gap-2">
            {CATEGORY_TABS.map((cat) => {
              const active = cat.id === invCategory;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setInvCategory(cat.id);
                    const nextList =
                      cat.id === 'all'
                        ? ALL_INVARIANTS
                        : ALL_INVARIANTS.filter((item) => item.category === cat.id);
                    if (nextList[0] && !nextList.some((i) => i.id === selectedInvId)) {
                      setSelectedInvId(nextList[0].id);
                    }
                  }}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-fd-primary/50 bg-fd-primary/12 text-fd-primary'
                      : 'border-fd-border bg-fd-background text-fd-muted-foreground hover:text-fd-foreground'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Selectable 12-Invariant Matrix */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:col-span-6">
              {visibleInvariants.map((inv) => {
                const active = inv.id === selectedInv.id;
                const badgeTone =
                  inv.severity === 'Security'
                    ? 'text-rose-600 dark:text-rose-400'
                    : inv.severity === 'Runtime Safety'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-sky-600 dark:text-sky-400';

                return (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => setSelectedInvId(inv.id)}
                    className={`flex cursor-pointer flex-col items-start rounded-xl border p-3 text-left transition-all ${
                      active
                        ? 'border-fd-primary bg-fd-primary/10 shadow-xs'
                        : 'border-fd-border bg-fd-background hover:border-fd-foreground/30'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="shrink-0 whitespace-nowrap font-mono text-xs font-bold text-fd-foreground">
                        {inv.id}
                      </span>
                      <span className={`shrink-0 whitespace-nowrap font-mono text-[10px] font-semibold ${badgeTone}`}>
                        {inv.severity}
                      </span>
                    </div>
                    <span className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug text-fd-muted-foreground">
                      {inv.title}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Selected Invariant Inspector */}
            <div className="flex flex-col justify-between rounded-xl border border-fd-border bg-fd-background p-5 lg:col-span-6">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-fd-primary/15 px-2.5 py-1 font-mono text-xs font-bold text-fd-primary">
                      {selectedInv.id}
                    </span>
                    <span className="rounded-full border border-fd-border bg-fd-secondary px-2.5 py-0.5 text-[11px] font-semibold text-fd-foreground">
                      {selectedInv.severity}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-fd-muted-foreground">
                    owner: {selectedInv.owner}
                  </span>
                </div>

                <h4 className="mt-3 text-base font-bold text-fd-foreground">{selectedInv.title}</h4>

                <div className="mt-4 space-y-3.5">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-fd-muted-foreground">
                      Exact rule enforced at boot
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-fd-foreground/90">
                      {selectedInv.rule}
                    </p>
                  </div>

                  <div className="rounded-lg border border-fd-border/80 bg-fd-card p-3.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-fd-primary">
                      Production bug it prevents
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-fd-muted-foreground">
                      {selectedInv.prevents}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-fd-border/75 pt-3 font-mono text-xs">
                <span className="text-fd-muted-foreground">Error code on failure:</span>
                <span className="font-bold text-rose-600 dark:text-rose-400">{selectedInv.errorCode}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import {
  Clock,
  KeyRound,
  Lock,
  ShieldAlert,
  UserRound,
  Webhook,
} from 'lucide-react';
import { type ComponentType, useCallback, useEffect, useMemo, useState } from 'react';
import {
  type PipelineDetour,
  type PipelineStepItem,
  PipelineStepper,
  type StepState,
} from './pipeline-stepper';
import {
  type StageCodeLine,
  type StageTone,
  type TraceTelemetryField,
  VisualStage,
} from './visual-stage';

type AuthScenarioId =
  | 'expired-jwt'
  | 'anonymous-optional'
  | 'suspended-member'
  | 'cross-tenant-denial'
  | 'policy-timeout'
  | 'webhook-replay';

interface AuthScenarioMeta {
  readonly id: AuthScenarioId;
  readonly label: string;
  readonly tone: 'ok' | 'err' | 'warn' | 'fn';
  readonly icon: ComponentType<{ readonly className?: string; readonly 'aria-hidden'?: 'true' | boolean }>;
}

interface AuthPipeStep {
  readonly stageIdx: number;
  readonly title: string;
  readonly caption: string;
  readonly statusPill: string;
  readonly statusTone: 'ok' | 'err' | 'warn' | 'bun';
  readonly codeLines: readonly number[];
  readonly stageLabel: string;
  readonly httpStatus: string;
  readonly code: string;
  readonly audit: string;
  readonly statusTelemetryTone: StageTone;
}

const SCENARIOS: readonly AuthScenarioMeta[] = [
  { id: 'expired-jwt', label: 'Expired JWT + Cookie', tone: 'err', icon: KeyRound },
  { id: 'anonymous-optional', label: 'Anonymous Optional', tone: 'fn', icon: UserRound },
  { id: 'suspended-member', label: 'Suspended Member', tone: 'err', icon: ShieldAlert },
  { id: 'cross-tenant-denial', label: 'Cross-Tenant Denial', tone: 'warn', icon: Lock },
  { id: 'policy-timeout', label: 'Policy Timeout', tone: 'warn', icon: Clock },
  { id: 'webhook-replay', label: 'Webhook Replay', tone: 'err', icon: Webhook },
] as const;

const STAGES = [
  {
    id: 'authenticate',
    label: 'Authenticate',
    sub: 'composeProviders()',
    detail:
      'Runs configured credential providers in order. An explicit unauthenticated result stops immediately and fails closed with 401 without falling back to cookies.',
  },
  {
    id: 'authority',
    label: 'Authority',
    sub: 'resolveAuthority()',
    detail:
      'Resolves live membership and canonical TenantScope. Inactive or non-member results drop stale token roles and permissions before authorization runs.',
  },
  {
    id: 'authorize',
    label: 'Authorize / Webhook',
    sub: 'authorize() / HMAC',
    detail:
      'Runs policy evaluation with a composed AbortSignal and timeoutMs (0 retries), or verifies webhook HMAC signatures and ReplayStore.claim() uniqueness.',
  },
  {
    id: 'outcome',
    label: 'Outcome & Audit',
    sub: 'status + onDecision',
    detail:
      'Emits the client HTTP response and invokes onDecision with minimized identifiers. Cross-tenant denials mask to 404 while preserving the true audit reasonCode.',
  },
] as const;

const AUTH_CODE: readonly StageCodeLine[] = [
  { n: 1, text: 'const auth = createAuth({' },
  { n: 2, text: '  provider: composeProviders([jwtProvider, cookieProvider]),', clickable: true },
  { n: 3, text: '  authority: async ({ auth }) => resolveMembership(auth),', clickable: true },
  { n: 4, text: '  defaults: { crossTenantDenialMode: "404", onDecision },' },
  { n: 5, text: '});' },
  { n: 6, text: 'app.get("/public", auth.optional(), (ctx) => ctx.json({ ok: true }));', clickable: true },
  { n: 7, text: 'app.get("/orders/:id", auth.protect({ evaluate, timeoutMs: 250 }), handler);', clickable: true },
  { n: 8, text: 'app.post("/webhooks/stripe", verifyWebhook({ secret, replayStore }), onHook);', clickable: true },
] as const;

function buildAuthSteps(scenario: AuthScenarioId): readonly AuthPipeStep[] {
  switch (scenario) {
    case 'expired-jwt':
      return [
        {
          stageIdx: 0,
          title: 'jwtProvider returns unauthenticated',
          caption:
            'composeProviders() stops immediately on expired JWT. cookieProvider is never invoked so downgrade fallback is blocked.',
          statusPill: 'UNAUTHENTICATED',
          statusTone: 'err',
          codeLines: [2],
          stageLabel: '1 · Authenticate',
          httpStatus: '401',
          code: 'AUTH_INVALID_CREDENTIALS',
          audit: 'pending',
          statusTelemetryTone: 'err',
        },
        {
          stageIdx: 3,
          title: 'Client receives 401; fallback blocked',
          caption:
            'Authority and Authorize stages are skipped. onDecision records the fail-closed authentication denial.',
          statusPill: '401 FAIL-CLOSED',
          statusTone: 'err',
          codeLines: [2, 4],
          stageLabel: '4 · Outcome & Audit',
          httpStatus: '401',
          code: 'AUTH_INVALID_CREDENTIALS',
          audit: 'deny (cookie skipped)',
          statusTelemetryTone: 'err',
        },
      ];

    case 'anonymous-optional':
      return [
        {
          stageIdx: 0,
          title: 'All providers abstain on auth.optional()',
          caption:
            'No credentials were supplied. auth.optional() stores a frozen UnauthenticatedAuthContext (authenticated: false).',
          statusPill: 'ABSTAIN',
          statusTone: 'bun',
          codeLines: [6],
          stageLabel: '1 · Authenticate',
          httpStatus: 'continue',
          code: 'authenticated: false',
          audit: 'none',
          statusTelemetryTone: 'fn',
        },
        {
          stageIdx: 3,
          title: 'Handler responds 200 without authority/authz',
          caption:
            'Both resolveAuthority() and authorize() are bypassed because authentication abstained on an optional route.',
          statusPill: '200 ANONYMOUS',
          statusTone: 'ok',
          codeLines: [6],
          stageLabel: '4 · Outcome & Audit',
          httpStatus: '200',
          code: 'authenticated: false',
          audit: 'skipped (optional)',
          statusTelemetryTone: 'ok',
        },
      ];

    case 'suspended-member':
      return [
        {
          stageIdx: 0,
          title: 'jwtProvider validates signature and claims',
          caption:
            'Identity proof succeeds with stale token roles/permissions. Control proceeds to live authority resolution.',
          statusPill: 'JWT OK',
          statusTone: 'ok',
          codeLines: [2],
          stageLabel: '1 · Authenticate',
          httpStatus: 'continue',
          code: 'authenticated',
          audit: 'allow (authn)',
          statusTelemetryTone: 'ok',
        },
        {
          stageIdx: 1,
          title: 'resolveAuthority() returns inactive',
          caption:
            'Live membership lookup marks the principal inactive. Stale JWT roles and permissions are dropped before authorize() runs.',
          statusPill: 'INACTIVE',
          statusTone: 'err',
          codeLines: [3],
          stageLabel: '2 · Authority',
          httpStatus: '403',
          code: 'AUTHZ_MEMBERSHIP_INACTIVE',
          audit: 'pending',
          statusTelemetryTone: 'err',
        },
        {
          stageIdx: 3,
          title: '403 returned; custom code overrides default',
          caption:
            'Client receives 403 AUTHZ_MEMBERSHIP_INACTIVE (resolveAuthority defaults to AUTHZ_SCOPE_DENIED unless the resolver sets code). Authorize stage is bypassed.',
          statusPill: '403 FORBIDDEN',
          statusTone: 'err',
          codeLines: [3, 4],
          stageLabel: '4 · Outcome & Audit',
          httpStatus: '403',
          code: 'AUTHZ_MEMBERSHIP_INACTIVE',
          audit: 'deny (perms dropped)',
          statusTelemetryTone: 'err',
        },
      ];

    case 'cross-tenant-denial':
      return [
        {
          stageIdx: 0,
          title: 'Provider authenticates principal',
          caption: 'Token passes verification and attaches the normalized AuthContext.',
          statusPill: 'AUTH OK',
          statusTone: 'ok',
          codeLines: [2],
          stageLabel: '1 · Authenticate',
          httpStatus: 'continue',
          code: 'authenticated',
          audit: 'allow (authn)',
          statusTelemetryTone: 'ok',
        },
        {
          stageIdx: 1,
          title: 'Authority resolves active canonical scope',
          caption: 'Membership is active for Tenant A. Canonical scope replaces any token hint.',
          statusPill: 'ACTIVE SCOPE',
          statusTone: 'ok',
          codeLines: [3],
          stageLabel: '2 · Authority',
          httpStatus: 'continue',
          code: 'scope: active',
          audit: 'allow (authority)',
          statusTelemetryTone: 'ok',
        },
        {
          stageIdx: 2,
          title: 'Policy denies cross-tenant resource access',
          caption:
            'Evaluator returns { allow: false, crossTenant: true, reasonCode: "AUTHZ_CROSS_TENANT_DENIED" } for a Tenant B order.',
          statusPill: 'CROSS-TENANT DENY',
          statusTone: 'warn',
          codeLines: [7],
          stageLabel: '3 · Authorize',
          httpStatus: '404 (masked)',
          code: 'AUTHZ_CROSS_TENANT_DENIED',
          audit: 'crossTenant: true',
          statusTelemetryTone: 'warn',
        },
        {
          stageIdx: 3,
          title: 'Client sees 404; audit keeps true reason',
          caption:
            'crossTenantDenialMode: "404" masks the response to NOT_FOUND to prevent enumeration while onDecision records AUTHZ_CROSS_TENANT_DENIED.',
          statusPill: '404 MASKED',
          statusTone: 'warn',
          codeLines: [4, 7],
          stageLabel: '4 · Outcome & Audit',
          httpStatus: '404',
          code: 'NOT_FOUND (client)',
          audit: 'AUTHZ_CROSS_TENANT_DENIED',
          statusTelemetryTone: 'warn',
        },
      ];

    case 'policy-timeout':
      return [
        {
          stageIdx: 0,
          title: 'Provider authenticates principal',
          caption: 'Bearer credential verifies cleanly and passes control to authority resolution.',
          statusPill: 'AUTH OK',
          statusTone: 'ok',
          codeLines: [2],
          stageLabel: '1 · Authenticate',
          httpStatus: 'continue',
          code: 'authenticated',
          audit: 'allow (authn)',
          statusTelemetryTone: 'ok',
        },
        {
          stageIdx: 1,
          title: 'Authority resolves active membership',
          caption: 'Canonical tenant scope is attached and ready for policy evaluation.',
          statusPill: 'ACTIVE SCOPE',
          statusTone: 'ok',
          codeLines: [3],
          stageLabel: '2 · Authority',
          httpStatus: 'continue',
          code: 'scope: active',
          audit: 'allow (authority)',
          statusTelemetryTone: 'ok',
        },
        {
          stageIdx: 2,
          title: 'AbortSignal fires after timeoutMs (250ms)',
          caption:
            'authorize() aborts the composed AbortSignal when timeoutMs elapses. Zero automatic retries are performed.',
          statusPill: 'ABORTED 250ms',
          statusTone: 'warn',
          codeLines: [7],
          stageLabel: '3 · Authorize',
          httpStatus: '503',
          code: 'AUTHZ_EVALUATOR_TIMEOUT',
          audit: 'retryable: true',
          statusTelemetryTone: 'warn',
        },
        {
          stageIdx: 3,
          title: 'Client receives 503 AUTHZ_EVALUATOR_TIMEOUT',
          caption:
            'Fails closed with 503 (retryable: true, 0 default retries) and logs the timeout event to onDecision.',
          statusPill: '503 TIMEOUT',
          statusTone: 'warn',
          codeLines: [4, 7],
          stageLabel: '4 · Outcome & Audit',
          httpStatus: '503',
          code: 'AUTHZ_EVALUATOR_TIMEOUT',
          audit: 'deny (0 retries)',
          statusTelemetryTone: 'warn',
        },
      ];

    case 'webhook-replay':
      return [
        {
          stageIdx: 0,
          title: 'verifyWebhook() reads raw bodySource',
          caption:
            'Mounted before bodyParser(), verifyWebhook() checks timestamp tolerance and reads the exact raw bytes for HMAC verification.',
          statusPill: 'RAW BODY',
          statusTone: 'bun',
          codeLines: [8],
          stageLabel: '1 · Authenticate',
          httpStatus: 'continue',
          code: 'timestamp ok',
          audit: 'webhook-hmac',
          statusTelemetryTone: 'bun',
        },
        {
          stageIdx: 2,
          title: 'HMAC OK, ReplayStore.claim() returns false',
          caption:
            'Signature matches with constant-time compare, then ReplayStore.claim(deliveryId) rejects the duplicate delivery. Authority stage is skipped.',
          statusPill: 'REPLAY CLAIM FALSE',
          statusTone: 'err',
          codeLines: [8],
          stageLabel: '3 · Webhook',
          httpStatus: '409',
          code: 'AUTH_WEBHOOK_REPLAYED',
          audit: 'duplicate delivery',
          statusTelemetryTone: 'err',
        },
        {
          stageIdx: 3,
          title: 'Duplicate rejected with 409 Conflict',
          caption:
            'Handler never executes twice. Client receives 409 AUTH_WEBHOOK_REPLAYED so upstream retries stay idempotent.',
          statusPill: '409 REPLAYED',
          statusTone: 'err',
          codeLines: [8],
          stageLabel: '4 · Outcome & Audit',
          httpStatus: '409',
          code: 'AUTH_WEBHOOK_REPLAYED',
          audit: 'deny (replayed)',
          statusTelemetryTone: 'err',
        },
      ];
  }
}

function scenarioPillStyle(
  meta: AuthScenarioMeta,
  active: boolean,
): { readonly borderColor: string; readonly backgroundColor: string; readonly color: string } {
  if (!active) {
    return {
      borderColor: 'var(--ds-line)',
      backgroundColor: 'var(--ds-page)',
      color: 'var(--ds-fg-secondary)',
    };
  }
  switch (meta.tone) {
    case 'err':
      return {
        borderColor: 'var(--ds-err)',
        backgroundColor: 'var(--ds-err-wash)',
        color: 'var(--ds-err-text)',
      };
    case 'warn':
      return {
        borderColor: 'var(--ds-warn)',
        backgroundColor: 'var(--ds-warn-wash)',
        color: 'var(--ds-warn-text)',
      };
    case 'fn':
      return {
        borderColor: 'var(--ds-fn-border)',
        backgroundColor: 'var(--ds-fn-wash)',
        color: 'var(--ds-fn-text)',
      };
    default:
      return {
        borderColor: 'var(--ds-ok)',
        backgroundColor: 'var(--ds-ok-wash)',
        color: 'var(--ds-ok-text)',
      };
  }
}

export function AuthPipelineVisualizer() {
  const [scenario, setScenario] = useState<AuthScenarioId>('expired-jwt');
  const steps = useMemo(() => buildAuthSteps(scenario), [scenario]);
  const [stepIdx, setStepIdx] = useState(() => buildAuthSteps('expired-jwt').length - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const safeIdx = Math.min(stepIdx, steps.length - 1);
  const current = steps[safeIdx] ?? steps[0];

  useEffect(() => {
    if (!playing || safeIdx >= steps.length - 1) return;
    const ms = Math.round(950 / speed);
    const id = window.setTimeout(() => {
      const next = Math.min(steps.length - 1, safeIdx + 1);
      setStepIdx(next);
      if (next >= steps.length - 1) {
        setPlaying(false);
      }
    }, ms);
    return () => window.clearTimeout(id);
  }, [playing, speed, scenario, safeIdx, steps.length]);

  const switchScenario = useCallback((next: AuthScenarioId) => {
    const nextSteps = buildAuthSteps(next);
    setScenario(next);
    setPlaying(false);
    setStepIdx(nextSteps.length - 1);
  }, []);

  const stepperItems: readonly PipelineStepItem[] = useMemo(() => {
    const visitedStages = new Set(steps.slice(0, safeIdx + 1).map((s) => s.stageIdx));
    return STAGES.map((st, idx) => {
      const skipped =
        (scenario === 'expired-jwt' && (idx === 1 || idx === 2)) ||
        (scenario === 'anonymous-optional' && (idx === 1 || idx === 2)) ||
        (scenario === 'suspended-member' && idx === 2) ||
        (scenario === 'webhook-replay' && idx === 1);

      let state: StepState = 'pending';
      if (skipped) {
        state = 'bypassed';
      } else if (idx === current.stageIdx) {
        state =
          current.statusTone === 'err' || current.statusTone === 'warn' ? 'error' : 'active';
      } else if (visitedStages.has(idx)) {
        const prevStep = steps.find((s) => s.stageIdx === idx);
        state =
          prevStep?.statusTone === 'err' || prevStep?.statusTone === 'warn' ? 'error' : 'done';
      }

      const sub =
        scenario === 'webhook-replay' && idx === 0
          ? 'rawBody + timestamp'
          : scenario === 'webhook-replay' && idx === 2
            ? 'HMAC + ReplayStore'
            : st.sub;

      return {
        id: st.id,
        label: st.label,
        sub,
        detail: st.detail,
        state,
      };
    });
  }, [scenario, steps, safeIdx, current]);

  const detour: PipelineDetour | null = useMemo(() => {
    if (scenario === 'expired-jwt' && safeIdx >= 0) {
      return { fromIndex: 0, toIndex: 3, label: '401 Fallback blocked', tone: 'err' };
    }
    if (scenario === 'anonymous-optional' && safeIdx >= 0) {
      return { fromIndex: 0, toIndex: 3, label: '200 Skip authz', tone: 'warn' };
    }
    if (scenario === 'suspended-member' && safeIdx >= 1) {
      return { fromIndex: 1, toIndex: 3, label: '403 Perms dropped', tone: 'err' };
    }
    if (scenario === 'webhook-replay' && safeIdx >= 1) {
      return { fromIndex: 0, toIndex: 2, label: 'No user authority', tone: 'warn' };
    }
    return null;
  }, [scenario, safeIdx]);

  const telemetry: readonly TraceTelemetryField[] = [
    { label: 'Stage', value: current.stageLabel, tone: 'fn' },
    { label: 'HTTP', value: current.httpStatus, tone: current.statusTelemetryTone },
    { label: 'Code', value: current.code, tone: current.statusTelemetryTone },
    { label: 'Audit', value: current.audit, tone: 'neutral' },
  ];

  const handleCodeLineSelect = useCallback(
    (lineNumber: number) => {
      if (lineNumber === 2) switchScenario('expired-jwt');
      else if (lineNumber === 3) switchScenario('suspended-member');
      else if (lineNumber === 6) switchScenario('anonymous-optional');
      else if (lineNumber === 7) switchScenario('cross-tenant-denial');
      else if (lineNumber === 8) switchScenario('webhook-replay');
    },
    [switchScenario],
  );

  const handleStepperSelect = useCallback(
    (stageIndex: number) => {
      const matchIdx = steps.findIndex((s) => s.stageIdx === stageIndex);
      if (matchIdx >= 0) {
        setPlaying(false);
        setStepIdx(matchIdx);
      }
    },
    [steps],
  );

  return (
    <VisualStage
      layout="stacked"
      ruleSummary="4-stage L1 auth pipeline: Authenticate -> Authority -> Authorize / Webhook -> Outcome & Audit. Failures fail closed with deterministic codes and audit events."
      trackLabel="@nextrush/auth · Pipeline"
      trackTone="fn"
      stepIndex={safeIdx}
      totalSteps={steps.length}
      stepTitle={current.title}
      stepCaption={current.caption}
      statusPill={current.statusPill}
      statusTone={current.statusTone}
      telemetry={telemetry}
      playing={playing}
      speed={speed}
      onPrev={() => {
        setPlaying(false);
        setStepIdx(Math.max(0, safeIdx - 1));
      }}
      onNext={() => {
        setPlaying(false);
        setStepIdx(Math.min(steps.length - 1, safeIdx + 1));
      }}
      onTogglePlay={() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setStepIdx((prev) => (prev + 1) % steps.length);
          return;
        }
        if (playing) {
          setPlaying(false);
        } else {
          setStepIdx(0);
          setPlaying(true);
        }
      }}
      onReset={() => {
        setPlaying(false);
        setStepIdx(0);
      }}
      onSelectStep={(idx) => {
        setPlaying(false);
        setStepIdx(idx);
      }}
      onSpeedChange={setSpeed}
      codeFile="src/auth-pipeline.ts"
      codeLines={AUTH_CODE}
      activeCodeLines={current.codeLines}
      onCodeLineSelect={handleCodeLineSelect}
      invariantText="An invalid JWT never falls back to cookies, and cross-tenant denials return 404 NOT_FOUND while auditing AUTHZ_CROSS_TENANT_DENIED."
      invariantActionLabel="Run cross-tenant denial"
      onInvariantAction={() => switchScenario('cross-tenant-denial')}
      controls={
        <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
          <legend className="sr-only">Auth pipeline scenario</legend>
          {SCENARIOS.map((meta) => {
            const Icon = meta.icon;
            const active = scenario === meta.id;
            return (
              <button
                key={meta.id}
                type="button"
                aria-pressed={active}
                onClick={() => switchScenario(meta.id)}
                className="ds-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors"
                style={scenarioPillStyle(meta, active)}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                {meta.label}
              </button>
            );
          })}
        </fieldset>
      }
      canvas={
        <PipelineStepper
          variant="pipeline"
          steps={stepperItems}
          detour={detour}
          selectedIndex={current.stageIdx}
          onSelectStep={handleStepperSelect}
          label="NextRush authentication and authorization pipeline"
        />
      }
    />
  );
}

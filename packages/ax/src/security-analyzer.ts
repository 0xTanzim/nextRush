import { NextRushError } from '@nextrush/errors';
import { normalizeRouteParityKey } from '@nextrush/core';
import { isMutatingMethod } from '@nextrush/http-codec/http';
import { readDataProperty } from '@nextrush/http-codec/metadata';
import { isStandardSchema } from '@nextrush/schema';
import { filterEffectiveStages, verifyRouteSecurityPolicy } from '@nextrush/stage/exec';
import {
  classifySecurityCapabilities,
  classifyStageEffects,
  isTenancyStage,
  readCanonicalAuthPolicy,
  SECURITY_PARITY_EFFECTS_MASK,
  StageEffects,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledRouteIR,
  DoctorCheck,
  IrDiagnostic,
  RouteAuthPolicy,
  SecurityCapability,
  SecurityProfile,
  StageIR,
} from '@nextrush/types';

export interface SecurityAnalysisOptions {
  readonly profile?: SecurityProfile;
  readonly strict?: boolean;
  readonly hasErrorHandler?: boolean;
  readonly existingChecks?: readonly DoctorCheck[];
}

const GATE_EFFECTS = StageEffects.ENFORCES_AUTHN;
const PARITY_CAPABILITIES: readonly SecurityCapability[] = [
  'authn',
  'authz',
  'cors',
  'csrf',
  'webhook-hmac',
  'rate-limit',
];

function effectsOf(stage: StageIR): number {
  if (typeof stage.fn !== 'function') return 0;
  const fnEffects = classifyStageEffects(stage.fn);
  if (fnEffects === 0) return 0;
  const claimed = stage.effects ?? 0;
  if (claimed === 0) return fnEffects;
  return claimed & fnEffects;
}

function capabilitiesOf(stage: StageIR): readonly SecurityCapability[] {
  if (typeof stage.fn !== 'function') return [];
  const fnCaps = classifySecurityCapabilities(stage.fn);
  if (fnCaps.length === 0) return [];
  const claimed = stage.securityCapabilities;
  if (claimed === undefined || claimed.length === 0) return fnCaps;
  const fnSet = new Set<SecurityCapability>(fnCaps);
  return claimed.filter((cap) => fnSet.has(cap));
}

function preHandlerSecurityFacts(route: CompiledRouteIR): {
  readonly effects: number;
  readonly capabilities: ReadonlySet<SecurityCapability>;
} {
  const effectiveStages = filterEffectiveStages(route.stages, route.method);
  let effects = 0;
  const capabilities = new Set<SecurityCapability>();
  for (const stage of effectiveStages) {
    effects |= effectsOf(stage);
    for (const cap of capabilitiesOf(stage)) capabilities.add(cap);
    if (stage.kind === StageKind.HANDLER) break;
  }
  return { effects, capabilities };
}

function formatMissingSecurityEffects(mask: number, missingCaps: readonly SecurityCapability[] = []): string {
  const names: string[] = [];
  if ((mask & StageEffects.ENFORCES_AUTHN) !== 0) names.push('ENFORCES_AUTHN');
  if ((mask & StageEffects.ENFORCES_AUTHZ) !== 0) names.push('ENFORCES_AUTHZ');
  if ((mask & StageEffects.RATE_LIMITS) !== 0) names.push('RATE_LIMITS');
  if ((mask & StageEffects.VALIDATES_INPUT) !== 0) names.push('VALIDATES_INPUT');
  for (const cap of missingCaps) {
    if (
      (cap === 'authn' && (mask & StageEffects.ENFORCES_AUTHN) !== 0) ||
      (cap === 'authz' && (mask & StageEffects.ENFORCES_AUTHZ) !== 0) ||
      (cap === 'rate-limit' && (mask & StageEffects.RATE_LIMITS) !== 0)
    ) {
      continue;
    }
    names.push(cap);
  }
  return names.join(', ');
}

function readRequestSchemas(route: CompiledRouteIR): {
  readonly hasBodySchema: boolean;
  readonly hasNonBodySchemaOnly: boolean;
} {
  const metadata = readDataProperty(route, 'metadata');
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return { hasBodySchema: false, hasNonBodySchemaOnly: false };
  }
  const request = readDataProperty(metadata, 'request');
  if (request === null || typeof request !== 'object' || Array.isArray(request)) {
    return { hasBodySchema: false, hasNonBodySchemaOnly: false };
  }
  const body = readDataProperty(request, 'body');
  if (isStandardSchema(body)) {
    return { hasBodySchema: true, hasNonBodySchemaOnly: false };
  }
  const hasOther =
    isStandardSchema(readDataProperty(request, 'query')) ||
    isStandardSchema(readDataProperty(request, 'params')) ||
    isStandardSchema(readDataProperty(request, 'headers'));
  return { hasBodySchema: false, hasNonBodySchemaOnly: hasOther };
}

function diagnosticSuffix(diag: IrDiagnostic, index: number): string {
  return diag.route ?? diag.stage ?? String(index);
}

export function analyzeSecurityPolicy(
  compiled: CompiledApp,
  options?: SecurityAnalysisOptions,
): readonly DoctorCheck[] {
  const candidate = compiled as unknown as {
    readonly schema?: unknown;
    readonly ir?: { readonly routes?: unknown };
  } | null;
  if (candidate === null || typeof candidate !== 'object' || !Array.isArray(candidate.ir?.routes)) {
    const received =
      candidate !== null && typeof candidate === 'object' && typeof candidate.schema === 'string'
        ? candidate.schema
        : typeof candidate;
    throw new NextRushError(
      `analyzeSecurityPolicy() expects a CompiledApp with \`ir.routes\`; received \`${received}\`.`,
      {
        code: 'AX_INVALID_INPUT',
        status: 400,
        fix: 'Pass the CompiledApp returned by app.compile(), or call doctor(app).',
      },
    );
  }
  const profile: SecurityProfile = options?.profile ?? 'strict-api';
  const strict = options?.strict ?? false;
  const policySeverity = strict ? 'error' : 'warning';
  const checks: DoctorCheck[] = [];
  const seen = new Set<string>();
  for (const check of options?.existingChecks ?? []) {
    seen.add(`${check.code}\u0000${check.target}`);
  }

  const push = (check: DoctorCheck): void => {
    const key = `${check.code}\u0000${check.target}`;
    if (seen.has(key)) return;
    seen.add(key);
    checks.push(check);
  };

  if (compiled.ir.isProduction && options?.hasErrorHandler === false) {
    push({
      id: 'sec-missing-error-handler',
      code: 'NR_SEC_MISSING_ERROR_HANDLER',
      severity: 'error',
      confidence: 'high',
      target: 'Application.middleware',
      message: 'Production application has no registered error handler.',
      fix: 'Register app.setErrorHandler(fn) or app.use(errorHandler()) before routes.',
      retryable: false,
      state: 'inferred',
    });
  }

  const diagnostics = compiled.diagnostics ?? [];
  diagnostics.forEach((diag, index) => {
    push({
      id: `ir-diag-${diag.code}-${diagnosticSuffix(diag, index)}`,
      code: diag.code,
      severity: diag.severity,
      confidence: 'high',
      target: diag.route ?? diag.stage ?? 'CompiledAppIR',
      message: diag.message,
      fix: diag.fix ?? 'Resolve the compiler diagnostic reported on the compiled IR.',
      retryable: false,
      state: 'inferred',
    });
  });

  const getSecurityEffectsByPattern = new Map<string, number>();
  const getSecurityCapsByPattern = new Map<string, Set<SecurityCapability>>();
  for (const route of compiled.ir.routes) {
    if (route.autoHead || route.method !== 'GET') continue;
    const key = normalizeRouteParityKey(route.pattern, compiled.ir);
    const facts = preHandlerSecurityFacts(route);
    const prev = getSecurityEffectsByPattern.get(key) ?? 0;
    getSecurityEffectsByPattern.set(key, prev | (facts.effects & SECURITY_PARITY_EFFECTS_MASK));
    let capSet = getSecurityCapsByPattern.get(key);
    if (capSet === undefined) {
      capSet = new Set<SecurityCapability>();
      getSecurityCapsByPattern.set(key, capSet);
    }
    for (const cap of PARITY_CAPABILITIES) {
      if (facts.capabilities.has(cap)) capSet.add(cap);
    }
  }

  for (const route of compiled.ir.routes) {
    if (route.method === 'HEAD') {
      const key = normalizeRouteParityKey(route.pattern, compiled.ir);
      const pairedGetEffects = getSecurityEffectsByPattern.get(key);
      const pairedGetCaps = getSecurityCapsByPattern.get(key);
      if (pairedGetEffects !== undefined || (pairedGetCaps !== undefined && pairedGetCaps.size > 0)) {
        const headFacts = preHandlerSecurityFacts(route);
        const missing = (pairedGetEffects ?? 0) & ~headFacts.effects;
        const missingCaps: SecurityCapability[] = [];
        if (pairedGetCaps !== undefined) {
          for (const cap of pairedGetCaps) {
            if (!headFacts.capabilities.has(cap)) missingCaps.push(cap);
          }
        }
        if (missing !== 0 || missingCaps.length > 0) {
          const target = `${route.method} ${route.pattern}`;
          const missingNames = formatMissingSecurityEffects(missing, missingCaps);
          push({
            id: `sec-head-parity-${route.method}-${route.pattern}`,
            code: 'NR_SEC_HEAD_PARITY_MISMATCH',
            severity: policySeverity,
            confidence: 'high',
            target,
            message: `Route "${target}" is missing security effect(s) enforced by paired GET ${route.pattern}: ${missingNames}.`,
            fix: `Apply matching ${missingNames} middleware to "${target}" so HEAD cannot weaken GET security policy.`,
            retryable: false,
            state: 'inferred',
          });
        }
        if (route.autoHead) continue;
      }
    }

    const target = `${route.method} ${route.pattern}`;
    const rawMeta = readDataProperty(route, 'metadata');
    const policyResult = readCanonicalAuthPolicy(rawMeta);
    let authPolicy: RouteAuthPolicy | undefined;
    if (policyResult.status === 'valid') {
      authPolicy = policyResult.value;
    } else if (policyResult.status !== 'absent') {
      push({
        id: `sec-invalid-auth-policy-${route.method}-${route.pattern}`,
        code: 'NR_SEC_INVALID_AUTH_POLICY',
        severity: policySeverity,
        confidence: 'high',
        target,
        message: `Route "${target}" declares an invalid or non-data authPolicy (${policyResult.status}).`,
        fix: "Set metadata.authPolicy as a plain data property to one of: 'public', 'authenticated', 'authorized', 'webhook-hmac'.",
        retryable: false,
        state: 'inferred',
      });
    }

    const stages = filterEffectiveStages(route.stages, route.method);
    let combinedEffects = 0;
    const combinedCaps = new Set<SecurityCapability>();
    let readBodyIdx = -1;
    let hasNonBodylessReadBody = false;
    let firstGateIdx = -1;
    let lastGateIdx = -1;
    let firstRateLimitIdx = -1;
    let lastRateLimitIdx = -1;
    let firstAuthIdx = -1;
    let firstAuthName: string | undefined;
    let firstMisorderedTenancyName: string | undefined;
    const untaggedGuards: { readonly index: number; readonly stage: StageIR }[] = [];
    const untaggedCustom: { readonly index: number; readonly stage: StageIR }[] = [];
    const schemaInfo = readRequestSchemas(route);
    let hasBodyValidationStage = schemaInfo.hasBodySchema;

    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i]!;
      const eff = effectsOf(stage);
      const caps = capabilitiesOf(stage);
      const isTenancy = isTenancyStage(stage.fn);
      if (isTenancy && firstAuthIdx !== -1 && i > firstAuthIdx && firstMisorderedTenancyName === undefined) {
        firstMisorderedTenancyName = stage.name;
      }
      if (stage.kind === StageKind.HANDLER) {
        combinedEffects |= eff;
        for (const cap of caps) combinedCaps.add(cap);
        if (
          (eff & StageEffects.VALIDATES_INPUT) !== 0 &&
          (!schemaInfo.hasNonBodySchemaOnly || (eff & StageEffects.READS_BODY) !== 0)
        ) {
          hasBodyValidationStage = true;
        }
        if ((eff & GATE_EFFECTS) !== 0 || caps.includes('authn')) {
          if (firstGateIdx === -1) firstGateIdx = i;
          lastGateIdx = i;
        }
        break;
      }
      if (
        firstAuthIdx === -1 &&
        ((eff & (StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ)) !== 0 ||
          (!isTenancy && (eff & StageEffects.PARSES_IDENTITY) !== 0) ||
          caps.includes('authn') ||
          caps.includes('authz'))
      ) {
        firstAuthIdx = i;
        firstAuthName = stage.name;
      }
      combinedEffects |= eff;
      for (const cap of caps) combinedCaps.add(cap);
      if (eff === 0 && caps.length === 0) {
        if (stage.kind === StageKind.GUARD) {
          untaggedGuards.push({ index: i, stage });
        } else if (
          stage.kind === StageKind.ONION ||
          stage.kind === StageKind.BEFORE ||
          stage.kind === StageKind.BODY
        ) {
          untaggedCustom.push({ index: i, stage });
        }
      }
      if (
        (eff & StageEffects.VALIDATES_INPUT) !== 0 &&
        (!schemaInfo.hasNonBodySchemaOnly || (eff & StageEffects.READS_BODY) !== 0)
      ) {
        hasBodyValidationStage = true;
      }
      if ((eff & StageEffects.READS_BODY) !== 0 || stage.kind === StageKind.BODY) {
        if (readBodyIdx === -1) readBodyIdx = i;
        if (stage.skipOnBodyless !== true) hasNonBodylessReadBody = true;
      }
      if ((eff & GATE_EFFECTS) !== 0 || caps.includes('authn')) {
        if (firstGateIdx === -1) firstGateIdx = i;
        lastGateIdx = i;
      }
      if ((eff & StageEffects.RATE_LIMITS) !== 0 || caps.includes('rate-limit')) {
        if (firstRateLimitIdx === -1) firstRateLimitIdx = i;
        lastRateLimitIdx = i;
      }
    }

    if (firstMisorderedTenancyName !== undefined && firstAuthName !== undefined) {
      push({
        id: `sec-auth-before-tenancy-${route.method}-${route.pattern}`,
        code: 'NR_SEC_AUTH_BEFORE_TENANCY',
        severity: policySeverity,
        confidence: 'high',
        target,
        message: `Route "${target}" runs auth stage "${firstAuthName}" before tenancy stage "${firstMisorderedTenancyName}".`,
        fix: 'Mount tenancy resolution before authentication (e.g. app.use(tenancy.middleware()) before auth.protect(), or @UseGuard(tenancy.Guard, AuthGuard)) so auth binds against the resolved ambient tenant.',
        retryable: false,
        state: 'inferred',
      });
    }

    const hasAuthN = combinedCaps.has('authn');
    const hasParsesIdentityOnly =
      (combinedEffects & StageEffects.PARSES_IDENTITY) !== 0 && !hasAuthN;
    const isMutation = isMutatingMethod(route.method);
    const isPublic = authPolicy === 'public';
    const isWebhookHmac = authPolicy === 'webhook-hmac';
    const explicitRequiresAuth = authPolicy === 'authenticated' || authPolicy === 'authorized';
    const policyVerdict = verifyRouteSecurityPolicy({
      policy: authPolicy,
      capabilities: combinedCaps,
      isMutation,
      profile,
    });
    const missingAuthn = policyVerdict.violations.includes('missing-authn');
    const missingWebhookHmac = policyVerdict.violations.includes('missing-webhook-hmac');
    const missingAuthz = policyVerdict.violations.includes('missing-authz');

    if (isPublic && combinedCaps.has('authz')) {
      push({
        id: `sec-public-with-authz-${route.method}-${route.pattern}`,
        code: 'NR_SEC_CONFLICTING_AUTH_POLICY',
        severity: policySeverity,
        confidence: 'high',
        target,
        message: `Route "${target}" declares authPolicy "public" while also attaching an ENFORCES_AUTHZ authorization stage.`,
        fix: 'Remove @Public() / authPolicy "public", or replace it with authPolicy "authorized".',
        retryable: false,
        state: 'inferred',
      });
    }

    if (missingAuthn || missingWebhookHmac) {
      const message = isWebhookHmac
        ? `Route "${target}" declares authPolicy "webhook-hmac" without the "webhook-hmac" security capability.`
        : hasParsesIdentityOnly
          ? `Route "${target}" has only PARSES_IDENTITY middleware; PARSES_IDENTITY only parses identity and does not enforce 401 authentication (ENFORCES_AUTHN).`
          : explicitRequiresAuth && !isMutation
            ? `Route "${target}" declares authPolicy "${String(authPolicy)}" without ENFORCES_AUTHN authentication enforcement.`
            : `Route "${target}" is a mutating endpoint without ENFORCES_AUTHN authentication enforcement.`;
      const fix = isWebhookHmac
        ? `Attach HMAC verification middleware via tagSecurityCapabilities(verifyHmac, ['webhook-hmac']) before the handler.`
        : profile === 'public-webhook'
          ? `Declare the route with { authPolicy: 'webhook-hmac' } if it is an HMAC-verified webhook, otherwise attach tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN). Mark intentionally unauthenticated mutations with { authPolicy: 'public' }.`
          : `Attach tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN) before the handler, or declare { authPolicy: 'public' } / { authPolicy: 'webhook-hmac' } when the route intentionally opts out.`;
      push({
        id: `sec-unauthenticated-mutation-${route.method}-${route.pattern}`,
        code: 'NR_SEC_UNAUTHENTICATED_MUTATION',
        severity: policySeverity,
        confidence: explicitRequiresAuth || isWebhookHmac ? 'high' : 'medium',
        target,
        message,
        fix,
        retryable: false,
        state: 'inferred',
      });
    }

    const explicitAuthorized = authPolicy === 'authorized';
    if (missingAuthz) {
      const message = explicitAuthorized
        ? `Route "${target}" declares authPolicy "authorized" but no stage enforces ENFORCES_AUTHZ.`
        : `Mutating route "${target}" enforces authentication (ENFORCES_AUTHN) under the "${profile}" profile without ENFORCES_AUTHZ.`;
      push({
        id: `sec-unauthorized-mutation-${route.method}-${route.pattern}`,
        code: 'NR_SEC_UNAUTHORIZED_MUTATION',
        severity: policySeverity,
        confidence: explicitAuthorized ? 'high' : 'medium',
        target,
        message,
        fix: 'Attach authorization middleware via tagStageEffects(authzMiddleware, StageEffects.ENFORCES_AUTHZ), decorate a DI CanActivate guard with @GuardEffects(\'authz\'), or change authPolicy to "authenticated" if only authentication is required.',
        retryable: false,
        state: 'inferred',
      });
    }

    if (!isWebhookHmac && readBodyIdx !== -1) {
      const authBeforeOrAt = firstGateIdx !== -1 && firstGateIdx <= readBodyIdx;
      const rateLimitBeforeOrAt = firstRateLimitIdx !== -1 && firstRateLimitIdx <= readBodyIdx;
      const unprotectedAuthAfter = lastGateIdx > readBodyIdx && !authBeforeOrAt;
      const unprotectedRateLimitAfter =
        lastRateLimitIdx > readBodyIdx && !rateLimitBeforeOrAt && !authBeforeOrAt;
      const gateAfter = unprotectedAuthAfter || unprotectedRateLimitAfter;
      if (gateAfter || (!authBeforeOrAt && !isPublic)) {
        const message = gateAfter
          ? `Route "${target}" reads the request body (READS_BODY) before ENFORCES_AUTHN or RATE_LIMITS middleware runs.`
          : `Route "${target}" reads the request body (READS_BODY) without a preceding ENFORCES_AUTHN gate.`;
        push({
          id: `sec-body-before-auth-${route.method}-${route.pattern}`,
          code: 'NR_SEC_BODY_BEFORE_AUTH',
          severity: policySeverity,
          confidence: 'high',
          target,
          message,
          fix: gateAfter
            ? "Move auth (StageEffects.ENFORCES_AUTHN, e.g. auth.protect()) and RATE_LIMITS middleware before body parsing (mount json() on the protected router after auth, e.g. `api.use(auth.protect()); api.use(json());`), or declare { authPolicy: 'webhook-hmac' } only for HMAC-verified webhooks."
            : "Move auth (StageEffects.ENFORCES_AUTHN, e.g. auth.protect()) before body parsing (mount `api.use(auth.protect()); api.use(json());` instead of global `app.use(json())`), or declare { authPolicy: 'public' } / { authPolicy: 'webhook-hmac' } when intentionally unauthenticated.",
          retryable: false,
          state: 'inferred',
        });
      }
    }

    if (
      readBodyIdx !== -1 &&
      !hasBodyValidationStage &&
      !(route.method === 'DELETE' && !hasNonBodylessReadBody)
    ) {
      push({
        id: `sec-unvalidated-body-${route.method}-${route.pattern}`,
        code: 'NR_SEC_UNVALIDATED_BODY',
        severity: policySeverity,
        confidence: 'medium',
        target,
        message: `Route "${target}" reads the request body (READS_BODY) without VALIDATES_INPUT validation.`,
        fix: 'Add validate({ body: schema }) or tagStageEffects(validator, StageEffects.VALIDATES_INPUT) after the body reader.',
        retryable: false,
        state: 'inferred',
      });
    }

    const routeRequiresAuth =
      explicitRequiresAuth || (isMutation && !isPublic && !isWebhookHmac);
    const includeCustom = routeRequiresAuth && !hasAuthN && untaggedCustom.length > 0;
    if (untaggedGuards.length > 0 || includeCustom) {
      const seenKeys = new Set<string>();
      const details: string[] = [];
      const names: string[] = [];
      const formatStage = (entry: { readonly index: number; readonly stage: StageIR }): void => {
        const s = entry.stage;
        const scope =
          typeof route.mountPrefix === 'string' && route.mountPrefix.length > 0
            ? route.mountPrefix
            : 'global';
        const dedupKey = `${String(entry.index)}\u0000${scope}\u0000${s.name}`;
        if (seenKeys.has(dedupKey)) return;
        seenKeys.add(dedupKey);
        details.push(`#${String(entry.index)} ${scope}:${s.name}`);
        if (!names.includes(s.name)) names.push(s.name);
      };
      for (const entry of untaggedGuards) {
        formatStage(entry);
      }
      if (includeCustom) {
        for (const entry of untaggedCustom) {
          formatStage(entry);
        }
      }
      const joinedDetails = details.join(', ');
      const joinedNames = names.join(', ');
      push({
        id: `sec-opaque-guard-${route.method}-${route.pattern}`,
        code: 'NR_SEC_OPAQUE_GUARD',
        severity: policySeverity,
        confidence: 'low',
        target,
        message: `Route "${target}" has opaque untagged stage(s) with unknown security effects: ${joinedDetails}; the route cannot be verified safe.`,
        fix: `Tag opaque stage(s) ${joinedNames} (${joinedDetails}) with tagStageEffects(fn, StageEffects.ENFORCES_AUTHN) or use createGuard(check, { effects }) so security policy can verify them.`,
        retryable: false,
        state: 'unknown',
      });
    }
  }

  return checks;
}

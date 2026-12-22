import {
  StageEffects,
  StageKind,
  type CompiledApp,
  type CompiledRouteIR,
  type DoctorCheck,
  type IrDiagnostic,
  type SecurityProfile,
  type StageIR,
} from '@nextrush/types';

import { readRouteAuthPolicy } from './semantic-projection';

export interface SecurityAnalysisOptions {
  readonly profile?: SecurityProfile;
  readonly strict?: boolean;
  readonly hasErrorHandler?: boolean;
  readonly existingChecks?: readonly DoctorCheck[];
}

const GATE_EFFECTS = StageEffects.ENFORCES_AUTHN | StageEffects.RATE_LIMITS;

function effectsOf(stage: StageIR): number {
  return stage.effects ?? 0;
}

function hasInlineBodySchema(route: CompiledRouteIR): boolean {
  const body = route.metadata?.request?.body;
  if (body === null || typeof body !== 'object') return false;
  if ('~standard' in body) {
    const std = (body as { '~standard'?: unknown })['~standard'];
    return (
      std !== null &&
      typeof std === 'object' &&
      typeof (std as { validate?: unknown }).validate === 'function'
    );
  }
  return Object.keys(body).length > 0;
}

function isMutationMethod(method: CompiledRouteIR['method']): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

function diagnosticSuffix(diag: IrDiagnostic, index: number): string {
  return diag.route ?? diag.stage ?? String(index);
}

export function analyzeSecurityPolicy(
  compiled: CompiledApp,
  options?: SecurityAnalysisOptions,
): readonly DoctorCheck[] {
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
      state: 'observed',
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
      state: 'observed',
    });
  });

  for (const route of compiled.ir.routes) {
    if (route.autoHead) continue;

    const target = `${route.method} ${route.pattern}`;
    const authPolicy = readRouteAuthPolicy(route);
    const stages = route.stages;
    let combinedEffects = 0;
    let handlerIndex = -1;
    let readBodyIdx = -1;
    let firstGateIdx = -1;
    let lastGateIdx = -1;
    const untaggedGuards: StageIR[] = [];
    const untaggedCustom: StageIR[] = [];
    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i]!;
      const eff = effectsOf(stage);
      if (stage.kind === StageKind.HANDLER) {
        if (handlerIndex === -1) {
          handlerIndex = i;
          combinedEffects |= eff;
        }
      } else {
        if (handlerIndex === -1) combinedEffects |= eff;
        if (eff === 0) {
          if (stage.kind === StageKind.GUARD) {
            untaggedGuards.push(stage);
          } else if (stage.kind === StageKind.ONION || stage.kind === StageKind.BEFORE) {
            untaggedCustom.push(stage);
          }
        }
      }
      if (readBodyIdx === -1 && (eff & StageEffects.READS_BODY) !== 0) readBodyIdx = i;
      if ((eff & GATE_EFFECTS) !== 0) {
        if (firstGateIdx === -1) firstGateIdx = i;
        lastGateIdx = i;
      }
    }
    if (handlerIndex === -1) {
      combinedEffects = 0;
      for (const stage of stages) {
        combinedEffects |= effectsOf(stage);
      }
    }

    const hasAuthN = (combinedEffects & StageEffects.ENFORCES_AUTHN) !== 0;
    const hasAuthZ = (combinedEffects & StageEffects.ENFORCES_AUTHZ) !== 0;
    const hasParsesIdentityOnly =
      (combinedEffects & StageEffects.PARSES_IDENTITY) !== 0 && !hasAuthN;
    const hasValidatesInput =
      (combinedEffects & StageEffects.VALIDATES_INPUT) !== 0 || hasInlineBodySchema(route);
    const isMutation = isMutationMethod(route.method);
    const isPublic = authPolicy === 'public';
    const isWebhookHmac = authPolicy === 'webhook-hmac';

    if (isMutation && !hasAuthN && !isPublic && !isWebhookHmac) {
      const message = hasParsesIdentityOnly
        ? `Route "${target}" is a mutating endpoint with only PARSES_IDENTITY middleware; PARSES_IDENTITY only parses identity and does not enforce 401 authentication (ENFORCES_AUTHN).`
        : `Route "${target}" is a mutating endpoint without ENFORCES_AUTHN authentication enforcement.`;
      const fix =
        profile === 'public-webhook'
          ? `Declare the route with { authPolicy: 'webhook-hmac' } if it is an HMAC-verified webhook, otherwise attach tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN). Mark intentionally unauthenticated mutations with { authPolicy: 'public' }.`
          : `Attach tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN) before the handler, or declare { authPolicy: 'public' } / { authPolicy: 'webhook-hmac' } when the route intentionally opts out.`;
      push({
        id: `sec-unauthenticated-mutation-${route.method}-${route.pattern}`,
        code: 'NR_SEC_UNAUTHENTICATED_MUTATION',
        severity: policySeverity,
        confidence: 'medium',
        target,
        message,
        fix,
        retryable: false,
        state: 'observed',
      });
    }

    const explicitAuthorized = authPolicy === 'authorized';
    const inferredMissingAuthz =
      isMutation &&
      !isPublic &&
      !isWebhookHmac &&
      (profile === 'strict-api' || profile === 'internal-service') &&
      hasAuthN;
    if (!hasAuthZ && (explicitAuthorized || inferredMissingAuthz)) {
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
        fix: 'Attach authorization middleware via tagStageEffects(authzMiddleware, StageEffects.ENFORCES_AUTHZ), or change authPolicy to "authenticated" if only authentication is required.',
        retryable: false,
        state: 'observed',
      });
    }

    if (!isWebhookHmac && readBodyIdx !== -1) {
      const gateBeforeOrAt = firstGateIdx !== -1 && firstGateIdx <= readBodyIdx;
      const gateAfter = lastGateIdx > readBodyIdx;
      if (!gateBeforeOrAt && (gateAfter || !isPublic)) {
        const message = gateAfter
          ? `Route "${target}" reads the request body (READS_BODY) before ENFORCES_AUTHN or RATE_LIMITS middleware runs.`
          : `Route "${target}" reads the request body (READS_BODY) without a preceding ENFORCES_AUTHN or RATE_LIMITS gate.`;
        push({
          id: `sec-body-before-auth-${route.method}-${route.pattern}`,
          code: 'NR_SEC_BODY_BEFORE_AUTH',
          severity: policySeverity,
          confidence: 'high',
          target,
          message,
          fix: "Move tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN) or tagStageEffects(rateLimiter, StageEffects.RATE_LIMITS) before the body-reading middleware, or declare { authPolicy: 'webhook-hmac' } only for HMAC-verified webhooks.",
          retryable: false,
          state: 'observed',
        });
      }
    }

    if ((combinedEffects & StageEffects.READS_BODY) !== 0 && !hasValidatesInput) {
      push({
        id: `sec-unvalidated-body-${route.method}-${route.pattern}`,
        code: 'NR_SEC_UNVALIDATED_BODY',
        severity: policySeverity,
        confidence: 'medium',
        target,
        message: `Route "${target}" reads the request body (READS_BODY) without VALIDATES_INPUT validation.`,
        fix: 'Add validate({ body: schema }) or tagStageEffects(validator, StageEffects.VALIDATES_INPUT) after the body reader.',
        retryable: false,
        state: 'observed',
      });
    }

    const routeRequiresAuth =
      authPolicy === 'authenticated' ||
      authPolicy === 'authorized' ||
      (isMutation && !isPublic && !isWebhookHmac);
    const includeCustom = routeRequiresAuth && !hasAuthN && untaggedCustom.length > 0;
    if (untaggedGuards.length > 0 || includeCustom) {
      const seenNames = new Set<string>();
      const names: string[] = [];
      for (const stage of untaggedGuards) {
        if (!seenNames.has(stage.name)) {
          seenNames.add(stage.name);
          names.push(stage.name);
        }
      }
      if (includeCustom) {
        for (const stage of untaggedCustom) {
          if (!seenNames.has(stage.name)) {
            seenNames.add(stage.name);
            names.push(stage.name);
          }
        }
      }
      const joined = names.join(', ');
      push({
        id: `sec-opaque-guard-${route.method}-${route.pattern}`,
        code: 'NR_SEC_OPAQUE_GUARD',
        severity: policySeverity,
        confidence: 'low',
        target,
        message: `Route "${target}" has opaque untagged stage(s) with unknown security effects: ${joined}; the route cannot be verified safe.`,
        fix: `Tag opaque stage(s) ${joined} with tagStageEffects(fn, StageEffects.ENFORCES_AUTHN) or the exact effects they enforce so security policy can verify them.`,
        retryable: false,
        state: 'unknown',
      });
    }
  }

  return checks;
}

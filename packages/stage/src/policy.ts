import type { RouteAuthPolicy, SecurityCapability, SecurityProfile } from '@nextrush/types';

export interface RouteSecurityPolicyInput {
  readonly policy: RouteAuthPolicy | undefined;
  readonly capabilities: ReadonlySet<SecurityCapability>;
  readonly isMutation: boolean;
  readonly profile?: SecurityProfile;
}

export type RouteSecurityPolicyViolation =
  | 'missing-authn'
  | 'missing-authz'
  | 'missing-webhook-hmac';

export interface RouteSecurityPolicyVerdict {
  readonly ok: boolean;
  readonly violations: readonly RouteSecurityPolicyViolation[];
}

export function verifyRouteSecurityPolicy(
  input: RouteSecurityPolicyInput
): RouteSecurityPolicyVerdict {
  const { policy, capabilities, isMutation, profile } = input;
  const hasAuthN = capabilities.has('authn');
  const hasAuthZ = capabilities.has('authz');
  const violations: RouteSecurityPolicyViolation[] = [];

  if (policy === 'webhook-hmac') {
    if (!capabilities.has('webhook-hmac')) {
      violations.push('missing-webhook-hmac');
    }
    return { ok: violations.length === 0, violations };
  }

  if (policy === 'authenticated') {
    if (!hasAuthN) {
      violations.push('missing-authn');
    } else if (
      isMutation &&
      !hasAuthZ &&
      (profile === 'strict-api' || profile === 'internal-service')
    ) {
      violations.push('missing-authz');
    }
    return { ok: violations.length === 0, violations };
  }

  if (policy === 'authorized') {
    if (!hasAuthN) violations.push('missing-authn');
    if (!hasAuthZ) violations.push('missing-authz');
    return { ok: violations.length === 0, violations };
  }

  if (policy === 'public' || policy === 'optional') {
    return { ok: true, violations };
  }

  if (isMutation) {
    if (!hasAuthN) {
      violations.push('missing-authn');
    } else if (!hasAuthZ && (profile === 'strict-api' || profile === 'internal-service')) {
      violations.push('missing-authz');
    }
  }

  return { ok: violations.length === 0, violations };
}

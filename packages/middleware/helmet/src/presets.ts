import type { Middleware } from '@nextrush/types';

import { STRICT_CSP_DIRECTIVES } from './constants.js';
import { helmet } from './middleware.js';
import { restrictivePermissionsPolicy } from './permissions.js';
import type {
  ContentSecurityPolicyOptions,
  HelmetOptions,
  StrictTransportSecurityOptions,
} from './types.js';

export function contentSecurityPolicy(options: ContentSecurityPolicyOptions = {}): Middleware {
  return helmet({
    contentSecurityPolicy: options,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    hsts: false,
    noSniff: false,
    originAgentCluster: false,
    referrerPolicy: false,
    xssFilter: false,
    ieNoOpen: false,
    permittedCrossDomainPolicies: false,
    hidePoweredBy: false,
  });
}

export function hsts(options: StrictTransportSecurityOptions = {}): Middleware {
  return helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    hsts: options,
    noSniff: false,
    originAgentCluster: false,
    referrerPolicy: false,
    xssFilter: false,
    ieNoOpen: false,
    permittedCrossDomainPolicies: false,
    hidePoweredBy: false,
  });
}

export function noSniff(): Middleware {
  return helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    hsts: false,
    noSniff: true,
    originAgentCluster: false,
    referrerPolicy: false,
    xssFilter: false,
    ieNoOpen: false,
    permittedCrossDomainPolicies: false,
    hidePoweredBy: false,
  });
}

export function referrerPolicy(
  policy: HelmetOptions['referrerPolicy'] = 'no-referrer'
): Middleware {
  return helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    hsts: false,
    noSniff: false,
    originAgentCluster: false,
    referrerPolicy: policy,
    xssFilter: false,
    ieNoOpen: false,
    permittedCrossDomainPolicies: false,
    hidePoweredBy: false,
  });
}

export function strictHelmet(overrides: Partial<HelmetOptions> = {}): Middleware {
  const strictOptions: HelmetOptions = {
    contentSecurityPolicy: {
      directives: STRICT_CSP_DIRECTIVES,
      useDefaults: false,
    },
    crossOriginEmbedderPolicy: 'require-corp',
    crossOriginOpenerPolicy: 'same-origin',
    crossOriginResourcePolicy: 'same-origin',
    dnsPrefetchControl: 'off',
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
    noSniff: true,
    originAgentCluster: true,
    permissionsPolicy: restrictivePermissionsPolicy(),
    referrerPolicy: 'no-referrer',
    xssFilter: false,
    ieNoOpen: true,
    permittedCrossDomainPolicies: 'none',
  };

  return helmet({ ...strictOptions, ...overrides });
}

export function apiHelmet(overrides: Partial<HelmetOptions> = {}): Middleware {
  const apiOptions: HelmetOptions = {
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: 'same-origin',
    crossOriginResourcePolicy: 'same-origin',
    dnsPrefetchControl: 'off',
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
    },
    noSniff: true,
    originAgentCluster: false,
    permissionsPolicy: undefined,
    referrerPolicy: 'no-referrer',
    xssFilter: false,
    ieNoOpen: true,
    permittedCrossDomainPolicies: 'none',
  };

  return helmet({ ...apiOptions, ...overrides });
}

export function devHelmet(): Middleware {
  const proc = typeof process !== 'undefined' ? process : undefined;
  if (proc?.env.NODE_ENV === 'production') {
    console.warn(
      '[@nextrush/helmet] WARNING: devHelmet() is being used in production. ' +
        'This provides relaxed security and is NOT recommended.'
    );
  }

  return helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    hsts: false,
    noSniff: true,
    originAgentCluster: false,
    referrerPolicy: 'no-referrer-when-downgrade',
    xssFilter: false,
    ieNoOpen: false,
    permittedCrossDomainPolicies: false,
  });
}

export function staticHelmet(overrides: Partial<HelmetOptions> = {}): Middleware {
  const staticOptions: HelmetOptions = {
    contentSecurityPolicy: {
      directives: {
        'default-src': ["'none'"],
        'img-src': ["'self'"],
        'font-src': ["'self'"],
        'style-src': ["'self'"],
      },
      useDefaults: false,
    },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: 'cross-origin',
    dnsPrefetchControl: 'off',
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
    },
    noSniff: true,
    originAgentCluster: false,
    referrerPolicy: 'no-referrer',
    xssFilter: false,
    ieNoOpen: true,
    permittedCrossDomainPolicies: 'none',
  };

  return helmet({ ...staticOptions, ...overrides });
}

export function logoutHelmet(
  clearData: HelmetOptions['clearSiteData'] = ['"cache"', '"cookies"', '"storage"']
): Middleware {
  return helmet({
    clearSiteData: clearData,
    noSniff: true,
    referrerPolicy: 'no-referrer',
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    hsts: false,
    originAgentCluster: false,
    xssFilter: false,
    ieNoOpen: false,
    permittedCrossDomainPolicies: false,
    hidePoweredBy: false,
  });
}

export function hidePoweredBy(): Middleware {
  return helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    dnsPrefetchControl: false,
    hsts: false,
    noSniff: false,
    originAgentCluster: false,
    referrerPolicy: false,
    xssFilter: false,
    ieNoOpen: false,
    permittedCrossDomainPolicies: false,
    hidePoweredBy: true,
  });
}

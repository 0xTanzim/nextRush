/**
 * @deprecated Use `Middleware` from `@nextrush/types` instead.
 */
export type Middleware<TContext = unknown> = (
  ctx: TContext,
  next?: () => Promise<void>
) => void | Promise<void>;

export interface HelmetContext {
  method: string;
  path: string;
  status: number;
  set: (name: string, value: string) => void;
  get?: (name: string) => string | undefined;
  remove?: (name: string) => void;
}

/**
 * @deprecated Use `Middleware` from `@nextrush/types` instead.
 */
export type HelmetMiddleware = (ctx: HelmetContext, next?: () => Promise<void>) => Promise<void>;

export type CspSourceValue =
  | "'self'"
  | "'unsafe-inline'"
  | "'unsafe-eval'"
  | "'unsafe-hashes'"
  | "'strict-dynamic'"
  | "'report-sample'"
  | "'wasm-unsafe-eval'"
  | "'none'"
  | 'blob:'
  | 'data:'
  | 'mediastream:'
  | 'filesystem:'
  | `'nonce-${string}'`
  | `'sha256-${string}'`
  | `'sha384-${string}'`
  | `'sha512-${string}'`
  | `https://${string}`
  | `http://${string}`
  | `wss://${string}`
  | `ws://${string}`
  | '*'
  | string;

export type CspSandboxValue =
  | 'allow-downloads'
  | 'allow-downloads-without-user-activation'
  | 'allow-forms'
  | 'allow-modals'
  | 'allow-orientation-lock'
  | 'allow-pointer-lock'
  | 'allow-popups'
  | 'allow-popups-to-escape-sandbox'
  | 'allow-presentation'
  | 'allow-same-origin'
  | 'allow-scripts'
  | 'allow-storage-access-by-user-activation'
  | 'allow-top-navigation'
  | 'allow-top-navigation-by-user-activation'
  | 'allow-top-navigation-to-custom-protocols';

export type CspDirectiveName =
  | 'default-src'
  | 'script-src'
  | 'script-src-attr'
  | 'script-src-elem'
  | 'style-src'
  | 'style-src-attr'
  | 'style-src-elem'
  | 'img-src'
  | 'font-src'
  | 'connect-src'
  | 'media-src'
  | 'object-src'
  | 'frame-src'
  | 'child-src'
  | 'worker-src'
  | 'frame-ancestors'
  | 'form-action'
  | 'base-uri'
  | 'manifest-src'
  | 'navigate-to'
  | 'prefetch-src'
  | 'sandbox'
  | 'block-all-mixed-content'
  | 'upgrade-insecure-requests'
  | 'require-trusted-types-for'
  | 'trusted-types'
  | 'report-uri'
  | 'report-to';

export interface ContentSecurityPolicyDirectives {
  'default-src'?: CspSourceValue[];
  'script-src'?: CspSourceValue[];
  'script-src-attr'?: CspSourceValue[];
  'script-src-elem'?: CspSourceValue[];
  'style-src'?: CspSourceValue[];
  'style-src-attr'?: CspSourceValue[];
  'style-src-elem'?: CspSourceValue[];
  'img-src'?: CspSourceValue[];
  'font-src'?: CspSourceValue[];
  'connect-src'?: CspSourceValue[];
  'media-src'?: CspSourceValue[];
  'object-src'?: CspSourceValue[];
  'frame-src'?: CspSourceValue[];
  'child-src'?: CspSourceValue[];
  'worker-src'?: CspSourceValue[];
  'frame-ancestors'?: CspSourceValue[];
  'form-action'?: CspSourceValue[];
  'base-uri'?: CspSourceValue[];
  'manifest-src'?: CspSourceValue[];
  'navigate-to'?: CspSourceValue[];
  'prefetch-src'?: CspSourceValue[];
  'block-all-mixed-content'?: boolean;
  'upgrade-insecure-requests'?: boolean;
  'require-trusted-types-for'?: "'script'"[];
  'trusted-types'?: string[];
  sandbox?: CspSandboxValue[] | boolean;
  'report-uri'?: string;
  'report-to'?: string;
}

export interface ContentSecurityPolicyOptions {
  directives?: ContentSecurityPolicyDirectives;
  reportOnly?: boolean;
  useDefaults?: boolean;
}

export interface StrictTransportSecurityOptions {
  /** @default 15552000 */
  maxAge?: number;
  includeSubDomains?: boolean;
  preload?: boolean;
}

export type ReferrerPolicyValue =
  | 'no-referrer'
  | 'no-referrer-when-downgrade'
  | 'origin'
  | 'origin-when-cross-origin'
  | 'same-origin'
  | 'strict-origin'
  | 'strict-origin-when-cross-origin'
  | 'unsafe-url';

export type CrossOriginEmbedderPolicyValue = 'require-corp' | 'credentialless' | 'unsafe-none';

export type CrossOriginOpenerPolicyValue =
  | 'same-origin'
  | 'same-origin-allow-popups'
  | 'noopener-allow-popups'
  | 'unsafe-none';

export type CrossOriginResourcePolicyValue = 'same-origin' | 'same-site' | 'cross-origin';

export type PermissionsPolicyFeature =
  | 'accelerometer'
  | 'ambient-light-sensor'
  | 'autoplay'
  | 'battery'
  | 'camera'
  | 'display-capture'
  | 'document-domain'
  | 'encrypted-media'
  | 'fullscreen'
  | 'geolocation'
  | 'gyroscope'
  | 'hid'
  | 'identity-credentials-get'
  | 'idle-detection'
  | 'local-fonts'
  | 'magnetometer'
  | 'microphone'
  | 'midi'
  | 'otp-credentials'
  | 'payment'
  | 'picture-in-picture'
  | 'publickey-credentials-create'
  | 'publickey-credentials-get'
  | 'screen-wake-lock'
  | 'serial'
  | 'speaker-selection'
  | 'storage-access'
  | 'usb'
  | 'web-share'
  | 'xr-spatial-tracking';

export type PermissionsPolicyAllowlist = 'self' | '*' | string;

export type PermissionsPolicyDirectives = Partial<
  Record<PermissionsPolicyFeature, PermissionsPolicyAllowlist[]>
> &
  Record<string, PermissionsPolicyAllowlist[] | undefined>;

export type ClearSiteDataValue =
  | '"cache"'
  | '"cookies"'
  | '"storage"'
  | '"executionContexts"'
  | '"*"';

export interface HelmetOptions {
  /** @default { useDefaults: true } */
  contentSecurityPolicy?: ContentSecurityPolicyOptions | false;
  /** @default 'require-corp' */
  crossOriginEmbedderPolicy?: CrossOriginEmbedderPolicyValue | false;
  /** @default 'same-origin' */
  crossOriginOpenerPolicy?: CrossOriginOpenerPolicyValue | false;
  /** @default 'same-origin' */
  crossOriginResourcePolicy?: CrossOriginResourcePolicyValue | false;
  /** @default 'off' */
  dnsPrefetchControl?: 'on' | 'off' | false;
  /** @default { maxAge: 15552000, includeSubDomains: true } */
  hsts?: StrictTransportSecurityOptions | false;
  /** @default true */
  noSniff?: boolean;
  /** @default true */
  originAgentCluster?: boolean;
  permissionsPolicy?: PermissionsPolicyDirectives | false;
  /** @default 'no-referrer' */
  referrerPolicy?: ReferrerPolicyValue | ReferrerPolicyValue[] | false;
  /** @default false */
  xssFilter?: boolean;
  /** @default true */
  ieNoOpen?: boolean;
  /** @default 'none' */
  permittedCrossDomainPolicies?: 'none' | 'master-only' | 'by-content-type' | 'all' | false;
  clearSiteData?: ClearSiteDataValue[] | false;
  reportingEndpoints?: Record<string, string> | false;
  /** @default true */
  hidePoweredBy?: boolean;
}

export type NonceProvider = () => string;

export interface CspWithNonceOptions extends ContentSecurityPolicyOptions {
  generateNonce?: boolean | NonceProvider;
  nonceStateKey?: string;
}

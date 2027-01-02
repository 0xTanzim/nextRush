import type {
  DI_TOKEN as DI_TOKEN_KEY,
  DISPATCH_SETTLED_SYNC as DISPATCH_SETTLED_SYNC_KEY,
  ROUTE_METADATA as ROUTE_METADATA_KEY,
  SECURITY_AUDIT as SECURITY_AUDIT_KEY,
} from '@nextrush/types';

export const DI_TOKEN: typeof DI_TOKEN_KEY =
  /* @__PURE__ */ Symbol.for('nextrush.di.token') as typeof DI_TOKEN_KEY;

export const DISPATCH_SETTLED_SYNC: typeof DISPATCH_SETTLED_SYNC_KEY =
  /* @__PURE__ */ Symbol.for('nextrush.dispatch.settledSync') as typeof DISPATCH_SETTLED_SYNC_KEY;
export const ROUTE_METADATA: typeof ROUTE_METADATA_KEY =
  /* @__PURE__ */ Symbol.for('nextrush.route.metadata') as typeof ROUTE_METADATA_KEY;
export const SECURITY_AUDIT: typeof SECURITY_AUDIT_KEY =
  /* @__PURE__ */ Symbol.for('nextrush.security.audit') as typeof SECURITY_AUDIT_KEY;

export const CLASS_OBSERVED_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.classObserved');
export const DOCTOR_PROVIDER: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.doctor.provider');
export const INGRESS_TIME_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.ingressMs');
export const INSPECT_PROVIDER: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.inspect.provider');
export const MIDDLEWARE_META: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.middleware.meta');
export const MIDDLEWARE_NAME_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.mwName');
export const RAW_ABORTED_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.rawAborted');
export const RAW_CLOSE_TARGET_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.rawCloseTarget');
export const RAW_SIGNAL_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.rawSignal');
export const ROUTE_PATH_RESTORE_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.routePathRestore');
export const ROUTES_OWNER_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.router.owner');
export const ROUTES_OWNERS_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.router.owners');
export const SECURITY_AUDITS_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.security.audits');
export const SKIP_ON_BODYLESS: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.skipOnBodyless');
export const STAGE_EFFECTS: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.stageEffects');
export const STAGE_KIND: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.stageKind');
export const STAGE_SECURITY_CAPABILITIES: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.stageSecurityCapabilities'
);
export const STREAM_OBSERVER_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.streamObs');
export const STREAM_SINK_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.streamSink');
export const TELEMETRY_CARRIER_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.telemetryCarrier');
export const TIMED_OUT_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.timedOut');
export const TRY_SKIP_UNCOMPRESSED: unique symbol = /* @__PURE__ */ Symbol.for('nr.skipZ');

export const CLASS_CONTAINER_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.class.container');
export const CLASS_INSPECTION_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.class.inspection');
export const CLASS_PARAM_DECORATOR_FACTORY_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  '@nextrush/class/createParamDecorator'
);
export const CLASS_REBIND_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.classRebind');
export const OBSERVE_ASYNC_FACTORY_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.observeAsyncFactory');
export const OBSERVE_ATTACH_CAPABILITIES_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nr.observeAttachCapabilities'
);
export const OBSERVE_HANDLE_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.observeHandle');
export const OBSERVE_MODULE_HANDLE_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.observeModuleHandle');
export const OBSERVE_RUN_SYNC_SPAN_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.observeRunSyncSpan');
export const OBSERVE_SAMPLED_CHECK_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.observeIsSampled');
export const OBSERVE_TRACE_SERVICES_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.observeTraceServices');
export const OBSERVE_TRACER_CLASS_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.observeTracerClass');
export const ROUTE_PREFIX_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.routePrefix');
export const ROUTER_SEAL_CONTROL_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.router.sealControl');
export const WRAPPED_STAGE_ORIGINS_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.wrappedStageOrigins');

export const STAGE_DESCRIPTOR_VERSION_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.stage.descriptor.v1'
);
export const JSON_FAST_STAGE_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nr.jsonFast');
export const AUTH_CONTEXT_KEY: unique symbol = /* @__PURE__ */ Symbol.for('nextrush.auth.context');
export const AUTH_REBIND_HOOK_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.auth.rebindHook'
);
export const ALLOW_CROSS_TENANT_AMBIENT_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.auth.allowCrossTenantAmbient'
);
export const TENANT_CONTEXT_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.tenant.context'
);
export const TENANCY_STAGE_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.tenancy.stage'
);
export const TENANCY_ROUTE_MODE_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.tenancy.routeMode'
);
export const GUARD_DENY_STATUS_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.guard.denyStatus'
);
export const GUARD_SKIP_ON_PUBLIC_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.guard.skipOnPublic'
);
export const GUARD_SKIP_ON_OPTIONAL_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.guard.skipOnOptional'
);
export const AUTH_PARAM_REQUIRED_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.auth.paramRequired'
);
export const WEBHOOK_CONTEXT_KEY: unique symbol = /* @__PURE__ */ Symbol.for(
  'nextrush.auth.webhookContext'
);

export const CLASS_REBIND_KEY: unique symbol = Symbol.for('nr.classRebind');
export const CLASS_INSPECTION_KEY: unique symbol = Symbol.for('nextrush.class.inspection');
export const CLASS_CONTAINER_KEY: unique symbol = Symbol.for('nextrush.class.container');
export const CLASS_PARAM_DECORATOR_FACTORY_KEY: unique symbol = Symbol.for(
  '@nextrush/class/createParamDecorator'
);

export const ROUTE_PREFIX_KEY: unique symbol = Symbol.for('nextrush.routePrefix');
export const ORIGINAL_PATH_KEY: unique symbol = Symbol.for('nextrush.originalPath');

export const OBSERVE_HANDLE_KEY: unique symbol = Symbol.for('nr.observeHandle');
export const OBSERVE_ATTACH_CAPABILITIES_KEY: unique symbol = Symbol.for('nr.observeAttachCapabilities');
export const OBSERVE_MODULE_HANDLE_KEY: unique symbol = Symbol.for('nr.observeModuleHandle');
export const OBSERVE_ASYNC_FACTORY_KEY: unique symbol = Symbol.for('nr.observeAsyncFactory');
export const OBSERVE_TRACER_CLASS_KEY: unique symbol = Symbol.for('nr.observeTracerClass');
export const OBSERVE_TRACER_TOKEN: unique symbol = Symbol.for('nr.observeTracer');
export const OBSERVE_TRACE_SERVICES_KEY: unique symbol = Symbol.for('nr.observeTraceServices');
export const OBSERVE_SAMPLED_CHECK_KEY: unique symbol = Symbol.for('nr.observeIsSampled');
export const OBSERVE_RUN_SYNC_SPAN_KEY: unique symbol = Symbol.for('nr.observeRunSyncSpan');
export const OTEL_SINK_FACTORY_KEY: unique symbol = Symbol.for('nr.otelSinkFactory');
export const STREAM_SINK_KEY: unique symbol = Symbol.for('nr.streamSink');
export const CLASS_SPAN_METADATA_KEY: unique symbol = Symbol.for('nr.classSpan');
export const CLASS_METRIC_METADATA_KEY: unique symbol = Symbol.for('nr.classMetric');
export const CLASS_NO_TRACE_METADATA_KEY: unique symbol = Symbol.for('nr.classNoTrace');
export const PROVIDER_TELEMETRY_STAGE3_KEY: unique symbol = Symbol.for('nr.providerTelemetryStage3');
export const SNAPSHOT_RESPONSE_HEADERS_KEY: unique symbol = Symbol.for('nextrush.snapshotResponseHeaders');
export const GET_RESPONSE_HEADER_KEY: unique symbol = Symbol.for('nextrush.getResponseHeader');
export const REMOVE_RESPONSE_HEADER_KEY: unique symbol = Symbol.for('nextrush.removeResponseHeader');
export const APP_PIPELINE_SEGMENTS_KEY: unique symbol = Symbol.for('nextrush.app.pipelineSegments');
export const CONTEXT_COLD_SLOT_KEY: unique symbol = Symbol.for('nextrush.context.cold');
export const CONTEXT_RESPONSE_HEADERS_KEY: unique symbol = Symbol.for('nextrush.context.responseHeaders');
export const AX_OVERRIDES_USED_KEY: unique symbol = Symbol.for('nextrush.ax.overridesUsed');
export const ROUTER_SEAL_CONTROL_KEY: unique symbol = Symbol.for('nextrush.router.sealControl');
export const WRAPPED_STAGE_ORIGINS_KEY: unique symbol = Symbol.for('nr.wrappedStageOrigins');

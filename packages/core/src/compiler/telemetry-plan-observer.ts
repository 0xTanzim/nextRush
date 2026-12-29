import type { TelemetryObserver } from '@nextrush/types';
import type { PlanObserver } from './plan-builder';

export const telemetryPlanObserver: PlanObserver = {
  name: 'telemetry',
  order: 100,
  observe(b, ctx) {
    const obs = (ctx.app as { readonly _telemetryObserver?: TelemetryObserver })._telemetryObserver;
    if (obs === undefined) return;
    const observePlan = (obs as {
      readonly observePlan?: (builder: typeof b, context: typeof ctx) => void;
    }).observePlan;
    if (typeof observePlan !== 'function') return;
    observePlan.call(obs, b, ctx);
  },
};

export const DEFAULT_PLAN_OBSERVERS: readonly PlanObserver[] = [telemetryPlanObserver];

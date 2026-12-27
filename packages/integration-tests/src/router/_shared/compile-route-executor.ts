import { StageKind } from '@nextrush/stage-meta';
import type { Context, Middleware, RouteHandler, StageIR } from '@nextrush/types';
import { compileStageExecutor } from '@nextrush/stage/exec';

export function compileRouteExecutor(
  handler: RouteHandler,
  middleware: readonly Middleware[] = []
): (ctx: Context) => Promise<void> {
  const stages: StageIR[] = middleware.map((fn) => ({
    kind: StageKind.ONION,
    name: fn.name || 'middleware',
    fn,
  }));
  stages.push({ kind: StageKind.HANDLER, name: handler.name || 'handler', fn: handler });
  return compileStageExecutor(stages, { warnDoubleResponse: false });
}

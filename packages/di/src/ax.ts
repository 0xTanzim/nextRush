import { INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type {
  AXFragment,
  DoctorCheck,
  DoctorReport,
} from '@nextrush/types';
import { DIError } from './errors.js';
import type {
  CompileOptions,
  CompiledContainer,
  Container,
  ContainerInspection,
  ProviderInspection,
} from './types.js';

export interface DIContainerInspection extends ContainerInspection {
  readonly schema: 'nextrush.di.ax.v1';
  readonly compiled: boolean;
}

function isCompiledContainer(target: Container | CompiledContainer): target is CompiledContainer {
  return typeof (target as CompiledContainer).inspect === 'function';
}

export function inspectContainer(
  target: Container | CompiledContainer,
): DIContainerInspection {
  if (isCompiledContainer(target)) {
    const info = target.inspect();
    return {
      schema: 'nextrush.di.ax.v1',
      compiled: true,
      requestSlotCount: info.requestSlotCount,
      hasLifecycleHooks: info.hasLifecycleHooks,
      hasRequestDisposers: info.hasRequestDisposers,
      providers: info.providers,
    };
  }

  const carrier = target as unknown as {
    [INSPECT_PROVIDER]?: () => AXFragment;
  };
  const fragment = carrier[INSPECT_PROVIDER]?.();
  const data = (fragment?.data ?? {}) as Partial<{
    requestSlotCount: number;
    hasLifecycleHooks: boolean;
    hasRequestDisposers: boolean;
    providers: readonly ProviderInspection[];
  }>;

  return {
    schema: 'nextrush.di.ax.v1',
    compiled: false,
    requestSlotCount: data.requestSlotCount ?? 0,
    hasLifecycleHooks: data.hasLifecycleHooks ?? false,
    hasRequestDisposers: data.hasRequestDisposers ?? false,
    providers: data.providers ?? [],
  };
}

export function doctorContainer(
  target: Container | CompiledContainer,
  options?: CompileOptions,
): DoctorReport {
  const checks: DoctorCheck[] = [];

  let inspection: DIContainerInspection;
  if (isCompiledContainer(target)) {
    inspection = inspectContainer(target);
  } else {
    try {
      const compiled = target.compile(options);
      inspection = inspectContainer(compiled);
    } catch (err) {
      inspection = inspectContainer(target);
      if (err instanceof DIError) {
        checks.push({
          id: `di-${err.code.toLowerCase()}`,
          code: err.code,
          severity: 'error',
          target: '@nextrush/di',
          message: err.message,
          fix: err.fix ?? 'Inspect container registrations and resolve the DI graph error.',
          retryable: false,
          state: 'observed',
        });
      } else {
        checks.push({
          id: 'di-compile-error',
          code: 'DI_COMPILE_ERROR',
          severity: 'error',
          target: '@nextrush/di',
          message: err instanceof Error ? err.message : 'Container compilation failed.',
          fix: 'Inspect container provider registrations.',
          retryable: false,
          state: 'observed',
        });
      }
    }
  }

  if (inspection.providers.length === 0) {
    checks.push({
      id: 'di-empty',
      code: 'NR_DI_EMPTY',
      severity: 'info',
      target: '@nextrush/di',
      message: 'DI container has zero registered providers.',
      fix: 'Register services via container.register(Token, { useClass: ... }) or @Module({ providers: [...] }).',
      retryable: false,
      state: 'declared',
    });
  }

  for (const provider of inspection.providers) {
    if (provider.bubbled) {
      checks.push({
        id: `di-bubbled-${provider.token}`,
        code: 'NR_DI_SCOPE_BUBBLED',
        severity: 'warning',
        target: provider.token,
        message: `${provider.token} was declared as "${provider.declaredScope}" but bubbled to "${provider.effectiveScope}" due to dependency "${provider.bubbledFrom ?? 'unknown'}".`,
        fix: `Align ${provider.token} scope to "${provider.effectiveScope}" or change "${provider.bubbledFrom ?? 'its dependency'}" to singleton.`,
        retryable: false,
        state: 'observed',
      });
    }
  }

  const errors = checks.filter((c) => c.severity === 'error').length;
  const warnings = checks.filter((c) => c.severity === 'warning').length;
  const info = checks.filter((c) => c.severity === 'info').length;

  return {
    schema: 'nextrush.doctor.v1',
    status: errors > 0 ? 'unhealthy' : warnings > 0 ? 'degraded' : 'healthy',
    environment: 'di',
    summary: { errors, warnings, info },
    checks,
  };
}

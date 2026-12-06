import { UsageError } from '../core/cli-error.js';
import { runtimeOf } from '../exec/runtimes.js';

const COMPARISON_PROFILES = new Set(['standard', 'full', 'stress']);

function unknownFrameworkError(frameworkIds, frameworks, label) {
  const unknown = frameworkIds.filter((id) => !frameworks[id]);
  if (frameworkIds.length === 0 || unknown.length > 0) {
    return new UsageError(
      `${label}: ${unknown.join(', ') || '(none provided)'}. Available: ${Object.keys(frameworks).join(', ')}`,
      { code: 'E_UNKNOWN_FRAMEWORK', fix: 'Run --describe and pick ids from "targets".' }
    );
  }
  return null;
}

export function selectFrameworkIds({ args, profileName, frameworks, defaultFrameworks = [] }) {
  if (args.frameworks) {
    const frameworkIds = String(args.frameworks)
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    const error = unknownFrameworkError(frameworkIds, frameworks, 'Unknown framework(s)');
    if (error) throw error;
    return frameworkIds;
  }

  if (args.framework) {
    const frameworkIds = [args.framework];
    const error = unknownFrameworkError(frameworkIds, frameworks, 'Unknown framework');
    if (error) throw error;
    return frameworkIds;
  }

  if (typeof args.rt === 'string' && args.rt.length > 0) {
    const targetRt = args.rt.trim();
    const matched = Object.entries(frameworks)
      .filter(([, fw]) => runtimeOf(fw) === targetRt)
      .map(([id]) => id);
    if (matched.length === 0) {
      const runtimes = [...new Set(Object.values(frameworks).map(runtimeOf))];
      throw new UsageError(`No registered targets for --rt ${targetRt}. Available runtimes: ${runtimes.join(', ')}`, {
        code: 'E_UNKNOWN_RUNTIME',
        fix: `Use --rt with one of: ${runtimes.join(', ')}.`,
      });
    }
    const defaults = defaultFrameworks.filter((id) => matched.includes(id));
    if (defaults.length > 0) return defaults;
    return matched;
  }

  if (args.compare === true || COMPARISON_PROFILES.has(profileName)) {
    return [...defaultFrameworks];
  }

  const target = Object.entries(frameworks).find(([, framework]) => framework.isTarget === true)?.[0];
  return [target ?? Object.keys(frameworks)[0]].filter(Boolean);
}

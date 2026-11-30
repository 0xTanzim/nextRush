const COMPARISON_PROFILES = new Set(['standard', 'full', 'stress']);

function unknownFrameworkError(frameworkIds, frameworks, label) {
  const unknown = frameworkIds.filter((id) => !frameworks[id]);
  if (frameworkIds.length === 0 || unknown.length > 0) {
    return new Error(
      `${label}: ${unknown.join(', ') || '(none provided)'}. Available: ${Object.keys(frameworks).join(', ')}`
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
      .filter(([, fw]) => (fw.runtime ?? 'node') === targetRt)
      .map(([id]) => id);
    if (matched.length === 0) {
      throw new Error(
        `No registered targets for --rt ${targetRt}. Available runtimes: ${[
          ...new Set(Object.values(frameworks).map((fw) => fw.runtime ?? 'node')),
        ].join(', ')}`
      );
    }
    if (targetRt === 'node' && defaultFrameworks.length > 0) {
      const defaults = defaultFrameworks.filter((id) => matched.includes(id));
      if (defaults.length > 0) return defaults;
    }
    return matched;
  }

  if (args.compare === true || COMPARISON_PROFILES.has(profileName)) {
    return [...defaultFrameworks];
  }

  if (frameworks['nextrush-v4']) return ['nextrush-v4'];
  return [Object.keys(frameworks)[0]].filter(Boolean);
}

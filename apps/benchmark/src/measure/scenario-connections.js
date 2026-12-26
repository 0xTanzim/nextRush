export function connectionsForScenario(scenario, connections) {
  if (!Array.isArray(connections) || connections.length === 0) return [];
  const cap = scenario?.maxConnections;
  if (typeof cap !== 'number' || !Number.isFinite(cap)) return [...connections];

  const allowed = connections.filter((level) => level <= cap);
  return allowed.length > 0 ? allowed : [Math.min(...connections)];
}

export function warmupConnectionsForScenario(scenario, defaultConnections) {
  const cap = scenario?.maxConnections;
  if (typeof cap !== 'number' || !Number.isFinite(cap)) return defaultConnections;
  return Math.min(defaultConnections, cap);
}

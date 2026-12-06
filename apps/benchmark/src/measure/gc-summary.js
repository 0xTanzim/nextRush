export function summarizeGcEvents(gcEvents) {
  const byType = {};
  let totalPauseMs = 0;

  for (const event of gcEvents) {
    totalPauseMs += event.pauseMs;
    const bucket = byType[event.type] ?? { count: 0, pauseMs: 0 };
    bucket.count += 1;
    bucket.pauseMs += event.pauseMs;
    byType[event.type] = bucket;
  }

  return { count: gcEvents.length, totalPauseMs, byType };
}

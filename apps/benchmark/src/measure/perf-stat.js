import { logWarn } from '../core/logging.js';
import { hasBinary } from '../core/binary.js';
import { appendTail, spawnDetached } from '../exec/process-supervisor.js';

export const DEFAULT_PERF_EVENTS =
  'task-clock:u,cycles:u,instructions:u,cache-references:u,cache-misses:u,branches:u,branch-misses:u,context-switches:u,page-faults:u';

export function hasPerf() {
  return process.platform === 'linux' && hasBinary('perf');
}

export function parsePerfStatCsv(csvText, totalRequests = 0) {
  const counters = {};
  for (const rawLine of String(csvText || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split(',');
    if (cols.length < 3) continue;

    const rawVal = cols[0].trim();
    const unit = cols[1].trim();
    const event = cols[2].trim().replace(/:u$/, '');
    if (!rawVal || rawVal.startsWith('<')) continue;

    const num = Number(rawVal);
    if (!Number.isFinite(num)) continue;
    counters[event] = { value: num, unit };
  }

  const cycles = counters.cycles?.value ?? null;
  const instructions = counters.instructions?.value ?? null;
  const cacheRefs = counters['cache-references']?.value ?? null;
  const cacheMisses = counters['cache-misses']?.value ?? null;
  const branches = counters.branches?.value ?? null;
  const branchMisses = counters['branch-misses']?.value ?? null;

  const ipc = cycles && instructions ? Math.round((instructions / cycles) * 100) / 100 : null;
  const cacheMissPct = cacheRefs && cacheMisses ? Math.round((cacheMisses / cacheRefs) * 10000) / 100 : null;
  const branchMissPct = branches && branchMisses ? Math.round((branchMisses / branches) * 10000) / 100 : null;

  return {
    taskClockMs: counters['task-clock']?.value ?? null,
    cycles,
    instructions,
    ipc,
    cacheReferences: cacheRefs,
    cacheMisses,
    cacheMissPct,
    branches,
    branchMisses,
    branchMissPct,
    contextSwitches: counters['context-switches']?.value ?? null,
    pageFaults: counters['page-faults']?.value ?? null,
    cyclesPerReq: totalRequests > 0 && cycles !== null ? Math.round(cycles / totalRequests) : null,
    instructionsPerReq: totalRequests > 0 && instructions !== null ? Math.round(instructions / totalRequests) : null,
  };
}

export function startPerfStat(pid, { events = DEFAULT_PERF_EVENTS } = {}) {
  if (!hasPerf()) {
    return {
      active: false,
      stop: async () => null,
    };
  }

  let stderr = '';
  let exited = false;
  let stopped = false;
  const child = spawnDetached('perf', ['stat', '-p', String(pid), '-x', ',', '-e', events], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.on('data', (d) => {
    stderr = appendTail(stderr, d.toString(), 32_768);
  });
  child.once('exit', () => {
    exited = true;
  });

  return {
    active: true,
    async stop(totalRequests = 0) {
      if (stopped) return null;
      stopped = true;
      if (!exited) {
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
            }
            resolve();
          }, 1000);
          timer.unref?.();
          child.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
          try {
            child.kill('SIGINT');
          } catch {
            clearTimeout(timer);
            resolve();
          }
        });
      }

      if (stderr.includes('perf_event_paranoid') || stderr.includes('Permission error')) {
        logWarn('perf stat skipped: kernel permissions prevented attaching to target PID.');
        return null;
      }

      const parsed = parsePerfStatCsv(stderr, totalRequests);
      if (parsed.taskClockMs === null && parsed.cycles === null && parsed.instructions === null) {
        return null;
      }
      return parsed;
    },
  };
}

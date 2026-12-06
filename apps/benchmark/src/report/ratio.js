export const DEFAULT_BOOTSTRAP_SAMPLES = 2000;
export const CONFIDENCE_LEVEL = 0.95;

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const isUsable = (values) =>
  Array.isArray(values) && values.length > 0 && values.every((v) => Number.isFinite(v));

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

function resampledMean(values, random) {
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[Math.floor(random() * values.length)];
  }
  return sum / values.length;
}

function interval(samples) {
  samples.sort((a, b) => a - b);
  const tail = (1 - CONFIDENCE_LEVEL) / 2;
  const lo = samples[Math.floor(tail * samples.length)];
  const hi = samples[Math.min(samples.length - 1, Math.ceil((1 - tail) * samples.length) - 1)];
  return { lo, hi };
}

const unresolved = (ratio, extra = {}) => ({ ratio, lo: null, hi: null, resolved: false, ...extra });

export function bootstrapRatio(numerator, denominator, { samples = DEFAULT_BOOTSTRAP_SAMPLES, seed = 1 } = {}) {
  if (!isUsable(numerator) || !isUsable(denominator)) return unresolved(null);

  const denominatorMean = mean(denominator);
  if (!(denominatorMean > 0)) return unresolved(null);

  const ratio = mean(numerator) / denominatorMean;
  if (numerator.length < 2 || denominator.length < 2) return unresolved(ratio);

  const random = seededRandom(seed);
  const draws = [];
  for (let i = 0; i < samples; i += 1) {
    const d = resampledMean(denominator, random);
    const n = resampledMean(numerator, random);
    if (d > 0) draws.push(n / d);
  }
  if (draws.length === 0) return unresolved(ratio);

  return { ratio, ...interval(draws), resolved: true };
}

export function bootstrapGeomean(cells, { samples = DEFAULT_BOOTSTRAP_SAMPLES, seed = 1 } = {}) {
  const usable = cells.filter(
    (cell) => isUsable(cell.num) && isUsable(cell.den) && mean(cell.num) > 0 && mean(cell.den) > 0
  );
  if (usable.length === 0) return unresolved(null, { cells: 0 });

  const ratio = Math.exp(mean(usable.map((cell) => Math.log(mean(cell.num) / mean(cell.den)))));
  const complete = usable.length === cells.length;
  const everyCellResolvable = usable.every((cell) => cell.num.length >= 2 && cell.den.length >= 2);
  if (!complete || !everyCellResolvable) return unresolved(ratio, { cells: cells.length });

  const random = seededRandom(seed);
  const draws = [];
  for (let i = 0; i < samples; i += 1) {
    let logSum = 0;
    let valid = true;
    for (const cell of usable) {
      const d = resampledMean(cell.den, random);
      const n = resampledMean(cell.num, random);
      if (!(d > 0) || !(n > 0)) {
        valid = false;
        break;
      }
      logSum += Math.log(n / d);
    }
    if (valid) draws.push(Math.exp(logSum / usable.length));
  }
  if (draws.length === 0) return unresolved(ratio, { cells: cells.length });

  return { ratio, ...interval(draws), resolved: true, cells: cells.length };
}

export const crossesOne = (ci) => !ci.resolved || (ci.lo <= 1 && ci.hi >= 1);

import { isForbiddenProtoKey } from '@nextrush/http-codec/metadata';
import { isProductionEnvironment } from './errors';
import type { MetricLabels } from './types';

export { isForbiddenProtoKey };

export const DEFAULT_MAX_SERIES = 1000;
export const OVERFLOW_SERIES_KEY = '__overflow__';

const FORBIDDEN_OBJECT_KEYS = new Set([
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
]);

const SUSPECT_HIGH_CARDINALITY_KEYS = new Set([
  'tenantid',
  'tenant_id',
  'userid',
  'user_id',
  'email',
  'id',
  'requestid',
  'request_id',
  'sessionid',
  'session_id',
  'traceid',
  'trace_id',
  'spanid',
  'span_id',
  'token',
  'ip',
  'clientip',
  'client_ip',
  'url',
  'rawurl',
  'raw_url',
  'uuid',
  'orderid',
  'order_id',
]);

export interface CardinalityGuardOptions {
  readonly maxSeries?: number;
  readonly warnHighCardinalityKeys?: boolean;
  readonly environment?: string;
  readonly onWarn?: (code: 'TELEMETRY_CARDINALITY_SUSPECT_KEY', message: string) => void;
}

export interface SanitizedSeries {
  readonly key: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly overflowed: boolean;
}

function isForbiddenMetricKey(key: string): boolean {
  return isForbiddenProtoKey(key) || FORBIDDEN_OBJECT_KEYS.has(key);
}

export function isSuspectHighCardinalityKey(key: string): boolean {
  return SUSPECT_HIGH_CARDINALITY_KEYS.has(key.toLowerCase());
}

const MAX_WARNED_KEYS = 256;
const MAX_REF_CACHE_PER_LABELS = 64;

export class CardinalityGuard {
  readonly maxSeries: number;
  private readonly warnHighCardinalityKeys: boolean;
  private readonly isProd: boolean;
  private readonly onWarn?: (code: 'TELEMETRY_CARDINALITY_SUSPECT_KEY', message: string) => void;
  private readonly activeSeries = new Map<string, Readonly<Record<string, string>>>();
  private readonly refCache = new WeakMap<MetricLabels, Map<string, SanitizedSeries>>();
  private readonly warnedKeys = new Set<string>();
  private _overflowCount = 0;
  private static readonly EMPTY_LABELS: Readonly<Record<string, string>> = Object.freeze(
    Object.create(null) as Record<string, string>
  );

  constructor(options: CardinalityGuardOptions = {}) {
    const maxSeries = options.maxSeries ?? DEFAULT_MAX_SERIES;
    this.maxSeries = Number.isFinite(maxSeries) && maxSeries >= 1 ? Math.floor(maxSeries) : DEFAULT_MAX_SERIES;
    this.warnHighCardinalityKeys = options.warnHighCardinalityKeys ?? true;
    this.isProd = isProductionEnvironment(options.environment);
    this.onWarn = options.onWarn;
  }

  get size(): number {
    return this.activeSeries.size;
  }

  get overflowCount(): number {
    return this._overflowCount;
  }

  resolve(metricName: string, labels?: MetricLabels): SanitizedSeries {
    const safeMetric = isForbiddenMetricKey(metricName) ? '__invalid_metric__' : metricName;

    if (labels !== undefined) {
      const byMetric = this.refCache.get(labels);
      if (byMetric !== undefined) {
        const cached = byMetric.get(safeMetric);
        if (cached !== undefined) {
          if (cached.overflowed) this._overflowCount += 1;
          return cached;
        }
      }
    } else {
      const existingEmpty = this.activeSeries.get(safeMetric);
      if (existingEmpty !== undefined) {
        return { key: safeMetric, labels: existingEmpty, overflowed: false };
      }
    }

    let key = safeMetric;
    let cleanLabels: Record<string, string> | undefined;

    if (labels !== undefined) {
      const keys = Object.keys(labels);
      const kLen = keys.length;
      if (kLen > 1) {
        let sorted = true;
        for (let i = 1; i < kLen; i++) {
          if (keys[i - 1]! > keys[i]!) {
            sorted = false;
            break;
          }
        }
        if (!sorted) keys.sort();
      }
      for (const rawKey of keys) {
        if (isForbiddenMetricKey(rawKey)) {
          continue;
        }
        if (this.warnHighCardinalityKeys && !this.isProd && isSuspectHighCardinalityKey(rawKey)) {
          this.emitSuspectKeyWarning(rawKey, safeMetric);
        }
        const rawVal = labels[rawKey];
        if (rawVal === undefined) continue;
        const val = String(rawVal);
        cleanLabels ??= Object.create(null) as Record<string, string>;
        cleanLabels[rawKey] = val;
        key += `\0${rawKey}=${val}`;
      }
    }

    const existing = this.activeSeries.get(key);
    if (existing !== undefined) {
      const res: SanitizedSeries = { key, labels: existing, overflowed: false };
      if (labels !== undefined) {
        let byMetric = this.refCache.get(labels);
        if (byMetric === undefined) {
          byMetric = new Map<string, SanitizedSeries>();
          this.refCache.set(labels, byMetric);
        }
        byMetric.set(safeMetric, res);
      }
      return res;
    }

    if (this.activeSeries.size >= this.maxSeries) {
      this._overflowCount += 1;
      const overflowKey = `${safeMetric}\0${OVERFLOW_SERIES_KEY}=true`;
      const existingOv = this.activeSeries.get(overflowKey);
      if (existingOv !== undefined) {
        return { key: overflowKey, labels: existingOv, overflowed: true };
      }
      const obj = Object.create(null) as Record<string, string>;
      obj[OVERFLOW_SERIES_KEY] = 'true';
      if (this.activeSeries.size === this.maxSeries) {
        this.activeSeries.set(overflowKey, obj);
      }
      return { key: overflowKey, labels: obj, overflowed: true };
    }

    const finalLabels = cleanLabels ?? CardinalityGuard.EMPTY_LABELS;
    this.activeSeries.set(key, finalLabels);
    const res: SanitizedSeries = { key, labels: finalLabels, overflowed: false };
    if (labels !== undefined) {
      let byMetric = this.refCache.get(labels);
      if (byMetric === undefined) {
        byMetric = new Map<string, SanitizedSeries>();
        this.refCache.set(labels, byMetric);
      } else if (byMetric.size >= MAX_REF_CACHE_PER_LABELS) {
        const oldest = byMetric.keys().next().value;
        if (oldest !== undefined) byMetric.delete(oldest);
      }
      byMetric.set(safeMetric, res);
    }
    return res;
  }

  reset(): void {
    this.activeSeries.clear();
    this.warnedKeys.clear();
    this._overflowCount = 0;
  }

  private emitSuspectKeyWarning(key: string, metricName: string): void {
    const cacheKey = `${metricName}:${key}`;
    if (this.warnedKeys.has(cacheKey)) {
      return;
    }
    if (this.warnedKeys.size >= MAX_WARNED_KEYS) {
      const oldest = this.warnedKeys.values().next().value;
      if (oldest !== undefined) this.warnedKeys.delete(oldest);
    }
    this.warnedKeys.add(cacheKey);
    const msg = `TELEMETRY_CARDINALITY_SUSPECT_KEY: Label "${key}" on metric "${metricName}" is likely high-cardinality and can exhaust memory. Use bounded enums (e.g. tenantTier) or span attributes instead.`;
    if (this.onWarn) {
      this.onWarn('TELEMETRY_CARDINALITY_SUSPECT_KEY', msg);
    } else if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(msg);
    }
  }
}

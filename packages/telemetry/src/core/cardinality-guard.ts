import { isProductionEnvironment } from './errors';
import type { MetricLabels } from './types';

export const DEFAULT_MAX_SERIES = 1000;
export const OVERFLOW_SERIES_KEY = '__overflow__';

const FORBIDDEN_PROTO_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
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

export function isForbiddenProtoKey(key: string): boolean {
  return FORBIDDEN_PROTO_KEYS.has(key);
}

export function isSuspectHighCardinalityKey(key: string): boolean {
  return SUSPECT_HIGH_CARDINALITY_KEYS.has(key.toLowerCase());
}

export class CardinalityGuard {
  readonly maxSeries: number;
  private readonly warnHighCardinalityKeys: boolean;
  private readonly isProd: boolean;
  private readonly onWarn?: (code: 'TELEMETRY_CARDINALITY_SUSPECT_KEY', message: string) => void;
  private readonly activeSeries = new Map<string, Readonly<Record<string, string>>>();
  private readonly warnedKeys = new Set<string>();
  private _overflowCount = 0;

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
    const cleanLabels = Object.create(null) as Record<string, string>;
    let key = metricName;

    if (labels !== undefined) {
      const keys = Object.keys(labels).sort();
      for (const rawKey of keys) {
        if (isForbiddenProtoKey(rawKey)) {
          continue;
        }
        if (this.warnHighCardinalityKeys && !this.isProd && isSuspectHighCardinalityKey(rawKey)) {
          this.emitSuspectKeyWarning(rawKey, metricName);
        }
        const rawVal = labels[rawKey];
        if (rawVal === undefined) continue;
        const val = String(rawVal);
        cleanLabels[rawKey] = val;
        key += `\0${rawKey}=${val}`;
      }
    }

    const existing = this.activeSeries.get(key);
    if (existing !== undefined) {
      return { key, labels: existing, overflowed: false };
    }

    if (this.activeSeries.size >= this.maxSeries) {
      this._overflowCount += 1;
      const overflowKey = `${metricName}\0${OVERFLOW_SERIES_KEY}=true`;
      let overflowLabels = this.activeSeries.get(overflowKey);
      if (overflowLabels === undefined) {
        const obj = Object.create(null) as Record<string, string>;
        obj[OVERFLOW_SERIES_KEY] = 'true';
        overflowLabels = obj;
        this.activeSeries.set(overflowKey, overflowLabels);
      }
      return { key: overflowKey, labels: overflowLabels, overflowed: true };
    }

    this.activeSeries.set(key, cleanLabels);
    return { key, labels: cleanLabels, overflowed: false };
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
    this.warnedKeys.add(cacheKey);
    const msg = `TELEMETRY_CARDINALITY_SUSPECT_KEY: Label "${key}" on metric "${metricName}" is likely high-cardinality and can exhaust memory. Use bounded enums (e.g. tenantTier) or span attributes instead.`;
    if (this.onWarn) {
      this.onWarn('TELEMETRY_CARDINALITY_SUSPECT_KEY', msg);
    } else if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(msg);
    }
  }
}

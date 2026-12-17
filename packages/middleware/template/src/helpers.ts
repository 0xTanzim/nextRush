import type { HelperFn, ValueHelper } from './template.types';

function toStr(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'symbol') return value.toString();
  if (typeof value === 'object') {
    return typeof (value as { toString?: unknown }).toString === 'function'
      ? (value as { toString(): string }).toString()
      : Object.prototype.toString.call(value);
  }
  return Function.prototype.toString.call(value);
}

export const upper: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  return toStr(value).toUpperCase();
};

export const lower: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  return toStr(value).toLowerCase();
};

export const capitalize: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const str = toStr(value);
  return str.charAt(0).toUpperCase() + str.slice(1);
};

export const titleCase: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  return toStr(value).replace(/\b\w/g, char => char.toUpperCase());
};

export const trim: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  return toStr(value).trim();
};

export const truncate: ValueHelper = (value, length = 50, suffix = '...') => {
  if (value === null || value === undefined) return '';
  const str = toStr(value);
  const len = typeof length === 'number' ? length : parseInt(toStr(length), 10);
  const suf = toStr(suffix);

  if (str.length <= len) return str;

  const maxLength = Math.max(0, len - suf.length);
  return str.slice(0, maxLength) + suf;
};

export const replace: ValueHelper = (value, search, replacement = '') => {
  if (value === null || value === undefined) return '';
  return toStr(value).split(toStr(search)).join(toStr(replacement));
};

export const padStart: ValueHelper = (value, length = 0, char = ' ') => {
  if (value === null || value === undefined) return '';
  const len = typeof length === 'number' ? length : parseInt(toStr(length), 10);
  return toStr(value).padStart(len, toStr(char));
};

export const padEnd: ValueHelper = (value, length = 0, char = ' ') => {
  if (value === null || value === undefined) return '';
  const len = typeof length === 'number' ? length : parseInt(toStr(length), 10);
  return toStr(value).padEnd(len, toStr(char));
};

function isHtmlTagStarter(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 33 ||
    code === 47 ||
    code === 63
  );
}

export const stripHtml: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const input = toStr(value);
  let out = '';
  let inTag = false;
  let quote = '';
  const len = input.length;
  for (let i = 0; i < len; i++) {
    const ch = input[i]!;
    if (inTag) {
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        inTag = false;
      }
      continue;
    }
    if (ch === '<') {
      let k = i + 1;
      while (k < len && input.charCodeAt(k) === 60) k++;
      if (k < len && isHtmlTagStarter(input.charCodeAt(k))) {
        inTag = true;
        quote = '';
        i = k - 1;
        continue;
      }
      if (k > i + 1) {
        out += input.slice(i, k);
        i = k - 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
};

export const split: ValueHelper = (value, separator = ',') => {
  if (value === null || value === undefined) return [];
  return toStr(value).split(toStr(separator));
};

export const join: ValueHelper = (value, separator = ', ') => {
  if (!Array.isArray(value)) return '';
  return value.join(toStr(separator));
};

export const reverse: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return [...(value as unknown[])].reverse();
  return toStr(value).split('').reverse().join('');
};

export const length: ValueHelper = (value) => {
  if (value === null || value === undefined) return 0;
  if (Array.isArray(value)) return value.length;
  return toStr(value).length;
};

export const formatNumber: ValueHelper = (value, locale = 'en-US') => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  if (isNaN(num)) return '';
  return num.toLocaleString(toStr(locale));
};

export const currency: ValueHelper = (value, currencyCode = 'USD', locale = 'en-US') => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  if (isNaN(num)) return '';
  return num.toLocaleString(toStr(locale), {
    style: 'currency',
    currency: toStr(currencyCode),
  });
};

export const percent: ValueHelper = (value, decimals = 0) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  if (isNaN(num)) return '';
  const dec = typeof decimals === 'number' ? decimals : parseInt(toStr(decimals), 10);
  return (num * 100).toFixed(dec) + '%';
};

export const round: ValueHelper = (value, decimals = 0) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  if (isNaN(num)) return '';
  const dec = typeof decimals === 'number' ? decimals : parseInt(toStr(decimals), 10);
  const factor = Math.pow(10, dec);
  return Math.round(num * factor) / factor;
};

export const floor: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  if (isNaN(num)) return '';
  return Math.floor(num);
};

export const ceil: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  if (isNaN(num)) return '';
  return Math.ceil(num);
};

export const abs: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  if (isNaN(num)) return '';
  return Math.abs(num);
};

export const add: ValueHelper = (value, addend = 0) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  const add = typeof addend === 'number' ? addend : parseFloat(toStr(addend));
  if (isNaN(num) || isNaN(add)) return '';
  return num + add;
};

export const subtract: ValueHelper = (value, subtrahend = 0) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  const sub = typeof subtrahend === 'number' ? subtrahend : parseFloat(toStr(subtrahend));
  if (isNaN(num) || isNaN(sub)) return '';
  return num - sub;
};

export const multiply: ValueHelper = (value, multiplier = 1) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  const mul = typeof multiplier === 'number' ? multiplier : parseFloat(toStr(multiplier));
  if (isNaN(num) || isNaN(mul)) return '';
  return num * mul;
};

export const divide: ValueHelper = (value, divisor = 1) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  const div = typeof divisor === 'number' ? divisor : parseFloat(toStr(divisor));
  if (isNaN(num) || isNaN(div) || div === 0) return '';
  return num / div;
};

export const mod: ValueHelper = (value, divisor = 1) => {
  if (value === null || value === undefined) return '';
  const num = typeof value === 'number' ? value : parseFloat(toStr(value));
  const div = typeof divisor === 'number' ? divisor : parseFloat(toStr(divisor));
  if (isNaN(num) || isNaN(div) || div === 0) return '';
  return num % div;
};

export const formatDate: ValueHelper = (value, format = 'YYYY-MM-DD') => {
  if (value === null || value === undefined) return '';

  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'number') {
    date = new Date(value);
  } else {
    date = new Date(toStr(value));
  }

  if (isNaN(date.getTime())) return '';

  const fmt = toStr(format);
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();

  return fmt
    .replace('YYYY', String(year))
    .replace('YY', String(year).slice(-2))
    .replace('MM', String(month).padStart(2, '0'))
    .replace('M', String(month))
    .replace('DD', String(day).padStart(2, '0'))
    .replace('D', String(day))
    .replace('HH', String(hours).padStart(2, '0'))
    .replace('H', String(hours))
    .replace('mm', String(minutes).padStart(2, '0'))
    .replace('m', String(minutes))
    .replace('ss', String(seconds).padStart(2, '0'))
    .replace('s', String(seconds));
};

export const timeAgo: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';

  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'number') {
    date = new Date(value);
  } else {
    date = new Date(toStr(value));
  }

  if (isNaN(date.getTime())) return '';

  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);

  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${String(Math.floor(seconds / 60))} minutes ago`;
  if (seconds < 86400) return `${String(Math.floor(seconds / 3600))} hours ago`;
  if (seconds < 2592000) return `${String(Math.floor(seconds / 86400))} days ago`;
  if (seconds < 31536000) return `${String(Math.floor(seconds / 2592000))} months ago`;
  return `${String(Math.floor(seconds / 31536000))} years ago`;
};

export const now: ValueHelper = () => {
  return new Date().toISOString();
};

export const year: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const date = value instanceof Date ? value : new Date(toStr(value));
  if (isNaN(date.getTime())) return '';
  return date.getFullYear();
};

/**
 * Get month from date (1-12)
 */
export const month: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const date = value instanceof Date ? value : new Date(toStr(value));
  if (isNaN(date.getTime())) return '';
  return date.getMonth() + 1;
};

export const day: ValueHelper = (value) => {
  if (value === null || value === undefined) return '';
  const date = value instanceof Date ? value : new Date(toStr(value));
  if (isNaN(date.getTime())) return '';
  return date.getDate();
};

export const first: ValueHelper = (value) => {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  return value[0];
};

export const last: ValueHelper = (value) => {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  return value[value.length - 1];
};

export const at: ValueHelper = (value, index = 0) => {
  if (!Array.isArray(value)) return undefined;
  const idx = typeof index === 'number' ? index : parseInt(toStr(index), 10);
  return value[idx];
};

export const slice: ValueHelper = (value, start = 0, end) => {
  if (!Array.isArray(value)) return [];
  const startIdx = typeof start === 'number' ? start : parseInt(toStr(start), 10);
  const endIdx = end !== undefined
    ? (typeof end === 'number' ? end : parseInt(toStr(end), 10))
    : undefined;
  return (value as unknown[]).slice(startIdx, endIdx);
};

export const sort: ValueHelper = (value, key) => {
  if (!Array.isArray(value)) return [];
  const arr = [...(value as unknown[])];

  if (key) {
    const k = toStr(key);
    return arr.sort((a, b) => {
      const aVal = a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : a;
      const bVal = b && typeof b === 'object' ? (b as Record<string, unknown>)[k] : b;

      if (aVal === bVal) return 0;
      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;

      return toStr(aVal).localeCompare(toStr(bVal));
    });
  }

  return arr.sort((a, b) => toStr(a).localeCompare(toStr(b)));
};

export const unique: ValueHelper = (value) => {
  if (!Array.isArray(value)) return [];
  return [...new Set(value as unknown[])];
};

export const compact: ValueHelper = (value) => {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).filter(Boolean);
};

export const flatten: ValueHelper = (value, depth = 1) => {
  if (!Array.isArray(value)) return [];
  const d = typeof depth === 'number' ? depth : parseInt(toStr(depth), 10);
  return (value as unknown[]).flat(d);
};

export const includes: ValueHelper = (value, item) => {
  if (Array.isArray(value)) return value.includes(item);
  if (typeof value === 'string') return value.includes(toStr(item));
  return false;
};

export const indexOf: ValueHelper = (value, item) => {
  if (Array.isArray(value)) return value.indexOf(item);
  if (typeof value === 'string') return value.indexOf(toStr(item));
  return -1;
};

const BLOCKED_PROPERTIES = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

export const keys: ValueHelper = (value) => {
  if (value === null || value === undefined || typeof value !== 'object') return [];
  return Object.keys(value);
};

export const values: ValueHelper = (value) => {
  if (value === null || value === undefined || typeof value !== 'object') return [];
  return Object.values(value as Record<string, unknown>);
};

export const entries: ValueHelper = (value) => {
  if (value === null || value === undefined || typeof value !== 'object') return [];
  return Object.entries(value);
};

export const get: ValueHelper = (value, path, defaultValue) => {
  if (value === null || value === undefined) return defaultValue;

  const parts = toStr(path).split('.');
  let current: unknown = value;

  for (const part of parts) {
    if (BLOCKED_PROPERTIES.has(part)) {
      return defaultValue;
    }

    if (current === null || current === undefined) return defaultValue;
    current = (current as Record<string, unknown>)[part];
  }

  return current !== undefined ? current : defaultValue;
};

export const eq: ValueHelper = (value, other) => {
  return value === other;
};

export const ne: ValueHelper = (value, other) => {
  return value !== other;
};

export const lt: ValueHelper = (value, other) => {
  if (value === null || value === undefined) return false;
  if (other === null || other === undefined) return false;
  return value < other;
};

export const lte: ValueHelper = (value, other) => {
  if (value === null || value === undefined) return false;
  if (other === null || other === undefined) return false;
  return value <= other;
};

export const gt: ValueHelper = (value, other) => {
  if (value === null || value === undefined) return false;
  if (other === null || other === undefined) return false;
  return value > other;
};

export const gte: ValueHelper = (value, other) => {
  if (value === null || value === undefined) return false;
  if (other === null || other === undefined) return false;
  return value >= other;
};

export const and: ValueHelper = (value, other) => {
  return Boolean(value && other);
};

export const or: ValueHelper = (value, other) => {
  return Boolean(value) || Boolean(other);
};

export const not: ValueHelper = (value) => {
  return !value;
};

export const isArray: ValueHelper = (value) => {
  return Array.isArray(value);
};

export const isObject: ValueHelper = (value) => {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
};

export const isString: ValueHelper = (value) => {
  return typeof value === 'string';
};

export const isNumber: ValueHelper = (value) => {
  return typeof value === 'number' && !isNaN(value);
};

export const isEmpty: ValueHelper = (value) => {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  if (typeof value === 'string') return value.length === 0;
  return false;
};

export const json: ValueHelper = (value, indent = 0) => {
  const spaces = typeof indent === 'number' ? indent : parseInt(String(indent), 10);
  return JSON.stringify(value, null, spaces);
};

export const safe: ValueHelper = (value) => {
  return value;
};

export const defaultValue: ValueHelper = (value, fallback = '') => {
  if (value === null || value === undefined) return fallback;
  return value;
};

export const conditional: ValueHelper = (value, ifTrue = '', ifFalse = '') => {
  return value ? ifTrue : ifFalse;
};

export const builtinHelpers: Record<string, HelperFn | ValueHelper> = {
  upper,
  lower,
  capitalize,
  titleCase,
  trim,
  truncate,
  replace,
  padStart,
  padEnd,
  stripHtml,
  split,
  join,
  reverse,
  length,

  formatNumber,
  currency,
  percent,
  round,
  floor,
  ceil,
  abs,
  add,
  subtract,
  multiply,
  divide,
  mod,

  formatDate,
  timeAgo,
  now,
  year,
  month,
  day,

  first,
  last,
  at,
  slice,
  sort,
  unique,
  compact,
  flatten,
  includes,
  indexOf,

  keys,
  values,
  entries,
  get,

  eq,
  ne,
  lt,
  lte,
  gt,
  gte,
  and,
  or,
  not,

  isArray,
  isObject,
  isString,
  isNumber,
  isEmpty,

  json,
  safe,
  default: defaultValue,
  if: conditional,
};

export function createHelperRegistry(): Map<string, HelperFn | ValueHelper> {
  return new Map(Object.entries(builtinHelpers));
}

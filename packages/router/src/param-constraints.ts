import type { ParamConstraintIR, ParamConstraintKind } from '@nextrush/types';
import { RouterError } from './errors';

export type ParamConstraintValidator = (value: string) => boolean;

export interface ParsedParamSegment {
  readonly name: string;
  readonly constraint?: ParamConstraintIR;
  readonly validator?: ParamConstraintValidator;
}

const MAX_INT_PARAM_LEN = 20;

function isIntParam(value: string): boolean {
  const len = value.length;
  if (len === 0 || len > MAX_INT_PARAM_LEN) return false;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x30 || c > 0x39) return false;
  }
  return true;
}

function isHexChar(c: number): boolean {
  return (
    (c >= 0x30 && c <= 0x39) ||
    (c >= 0x61 && c <= 0x66) ||
    (c >= 0x41 && c <= 0x46)
  );
}

function isUuidParam(value: string): boolean {
  if (value.length !== 36) return false;
  if (
    value.charCodeAt(8) !== 0x2d ||
    value.charCodeAt(13) !== 0x2d ||
    value.charCodeAt(18) !== 0x2d ||
    value.charCodeAt(23) !== 0x2d
  ) {
    return false;
  }
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) continue;
    if (!isHexChar(value.charCodeAt(i))) return false;
  }
  return true;
}

function isSlugParam(value: string): boolean {
  const len = value.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    const ok =
      (c >= 0x61 && c <= 0x7a) ||
      (c >= 0x30 && c <= 0x39) ||
      c === 0x2d;
    if (!ok) return false;
  }
  return true;
}

function isAlphaParam(value: string): boolean {
  const len = value.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    const ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
    if (!ok) return false;
  }
  return true;
}

function isAlnumParam(value: string): boolean {
  const len = value.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    const ok =
      (c >= 0x61 && c <= 0x7a) ||
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x30 && c <= 0x39);
    if (!ok) return false;
  }
  return true;
}

function createEnumValidator(values: readonly string[]): ParamConstraintValidator {
  const allowed = new Set(values);
  return (value: string): boolean => allowed.has(value);
}

const BUILTIN_VALIDATORS: Readonly<Record<Exclude<ParamConstraintKind, 'enum'>, ParamConstraintValidator>> = {
  int: isIntParam,
  uuid: isUuidParam,
  slug: isSlugParam,
  alpha: isAlphaParam,
  alnum: isAlnumParam,
};

const BUILTIN_CONSTRAINTS: Readonly<Record<Exclude<ParamConstraintKind, 'enum'>, ParamConstraintIR>> = {
  int: { kind: 'int', raw: 'int' },
  uuid: { kind: 'uuid', raw: 'uuid' },
  slug: { kind: 'slug', raw: 'slug' },
  alpha: { kind: 'alpha', raw: 'alpha' },
  alnum: { kind: 'alnum', raw: 'alnum' },
};

export function compileParamConstraint(constraint: ParamConstraintIR): ParamConstraintValidator {
  if (constraint.kind === 'enum') {
    return createEnumValidator(constraint.values);
  }
  return BUILTIN_VALIDATORS[constraint.kind];
}

const PARAM_NAME_PATTERN = /^[$_\p{ID_Start}][$\p{ID_Continue}\u200c\u200d]*$/u;

function isValidParamName(name: string): boolean {
  const len = name.length;
  if (len === 0) return false;
  const c0 = name.charCodeAt(0);
  if (c0 > 127) return PARAM_NAME_PATTERN.test(name);
  if (
    !((c0 >= 0x61 && c0 <= 0x7a) || (c0 >= 0x41 && c0 <= 0x5a) || c0 === 0x5f || c0 === 0x24)
  ) {
    return false;
  }
  for (let i = 1; i < len; i++) {
    const c = name.charCodeAt(i);
    if (c > 127) return PARAM_NAME_PATTERN.test(name);
    if (
      !(
        (c >= 0x61 && c <= 0x7a) ||
        (c >= 0x41 && c <= 0x5a) ||
        (c >= 0x30 && c <= 0x39) ||
        c === 0x5f ||
        c === 0x24
      )
    ) {
      return false;
    }
  }
  return true;
}

export function parseParamSegment(part: string, fullPath: string): ParsedParamSegment {
  const body = part.slice(1);
  const parenIdx = body.indexOf('(');
  if (parenIdx !== -1) {
    throw new RouterError(
      `Arbitrary regex parameter constraint "${part}" in "${fullPath}" is not supported.`,
      {
        code: 'NR_RTR_INVALID_CONSTRAINT',
        fix: 'Use a vetted zero-ReDoS constraint (:id<int>, :id<uuid>, :slug<slug>, :code<alpha>, :key<alnum>, :env<a|b>) or validate complex patterns with @nextrush/validation.',
        details: { path: fullPath, segment: part },
      }
    );
  }

  const ltIdx = body.indexOf('<');
  if (ltIdx === -1) {
    if (body.length === 0) {
      throw new RouterError(`Empty route parameter name in "${fullPath}".`, {
        code: 'NR_RTR_INVALID_CONSTRAINT',
        fix: 'Provide a non-empty parameter name after ":", e.g. "/users/:id".',
        details: { path: fullPath, segment: part },
      });
    }
    if (!isValidParamName(body)) {
      throw new RouterError(`Invalid parameter name "${body}" in "${fullPath}".`, {
        code: 'NR_RTR_INVALID_CONSTRAINT',
        fix: 'Use an identifier after ":", e.g. "/users/:id".',
        details: { path: fullPath, segment: part, name: body },
      });
    }
    return { name: body };
  }

  if (!body.endsWith('>')) {
    throw new RouterError(`Malformed parameter constraint "${part}" in "${fullPath}".`, {
      code: 'NR_RTR_INVALID_CONSTRAINT',
      fix: 'Close parameter constraints with ">", e.g. ":id<int>" or ":env<prod|dev>".',
      details: { path: fullPath, segment: part },
    });
  }

  const name = body.slice(0, ltIdx);
  if (!isValidParamName(name)) {
    throw new RouterError(`Invalid parameter name "${name}" in "${fullPath}".`, {
      code: 'NR_RTR_INVALID_CONSTRAINT',
      fix: 'Use an identifier before "<...>", e.g. ":id<int>".',
      details: { path: fullPath, segment: part, name },
    });
  }

  const raw = body.slice(ltIdx + 1, -1).trim();
  if (raw.length === 0) {
    throw new RouterError(`Empty parameter constraint in "${part}" at "${fullPath}".`, {
      code: 'NR_RTR_INVALID_CONSTRAINT',
      fix: 'Specify a vetted constraint such as "<int>", "<uuid>", "<slug>", "<alpha>", "<alnum>", or "<a|b>".',
      details: { path: fullPath, segment: part },
    });
  }

  if (raw === 'int' || raw === 'uuid' || raw === 'slug' || raw === 'alpha' || raw === 'alnum') {
    return { name, constraint: BUILTIN_CONSTRAINTS[raw], validator: BUILTIN_VALIDATORS[raw] };
  }

  if (raw.includes('|')) {
    const parts = raw.split('|');
    if (parts.some((v) => v.length === 0 || v.includes('/'))) {
      throw new RouterError(`Invalid enum parameter constraint "${part}" in "${fullPath}".`, {
        code: 'NR_RTR_INVALID_CONSTRAINT',
        fix: 'Use non-empty pipe-separated literals without "/", e.g. ":env<prod|staging|dev>".',
        details: { path: fullPath, segment: part, raw },
      });
    }
    const constraint: ParamConstraintIR = { kind: 'enum', raw, values: parts };
    return { name, constraint, validator: createEnumValidator(parts) };
  }

  throw new RouterError(`Unknown parameter constraint "<${raw}>" in "${fullPath}".`, {
    code: 'NR_RTR_INVALID_CONSTRAINT',
    fix: 'Use one of <int>, <uuid>, <slug>, <alpha>, <alnum>, or a pipe-separated literal enum <a|b>. For regex validation, use @nextrush/validation.',
    details: { path: fullPath, segment: part, raw },
  });
}

export function constraintKey(constraint: ParamConstraintIR | undefined): string {
  if (constraint === undefined) return '';
  return constraint.kind === 'enum' ? `enum:${constraint.raw}` : constraint.kind;
}

import type { Context, InferOutput, StandardSchemaV1 } from '@nextrush/types';

export type ValidationTarget = 'body' | 'query' | 'params' | 'headers';

export type RequestSchemas = Partial<Record<ValidationTarget, StandardSchemaV1>>;

export interface ValidateOptions {
  errorStatus?: number;
}

export interface ValidatedInput<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
  THeaders = unknown,
> {
  body?: TBody;
  query?: TQuery;
  params?: TParams;
  headers?: THeaders;
}

export type InferValidated<S extends RequestSchemas> = {
  [K in keyof S as S[K] extends StandardSchemaV1 ? K : never]: S[K] extends StandardSchemaV1
    ? InferOutput<S[K]>
    : never;
};

export interface ValidatedAccessor {
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  <T extends ValidatedInput = ValidatedInput>(ctx: Context): T;

  <TBody = unknown, TQuery = unknown, TParams = unknown, THeaders = unknown>(
    ctx: Context
  ): ValidatedInput<TBody, TQuery, TParams, THeaders>;

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  query<T = unknown>(ctx: Context): T | undefined;

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  params<T = unknown>(ctx: Context): T | undefined;

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  body<T = unknown>(ctx: Context): T | undefined;

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  headers<T = unknown>(ctx: Context): T | undefined;
}

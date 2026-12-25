import type {
  BODY_READER as BODY_READER_KEY,
  OUTGOING_RESPONSE as OUTGOING_RESPONSE_KEY,
} from '@nextrush/types';

export const OUTGOING_RESPONSE: typeof OUTGOING_RESPONSE_KEY =
  Symbol.for('nextrush.outgoing.response') as typeof OUTGOING_RESPONSE_KEY;
export const BODY_READER: typeof BODY_READER_KEY =
  Symbol.for('@nextrush/body-reader') as typeof BODY_READER_KEY;
export const SET_TRUSTED_HEADERS: unique symbol = Symbol.for('nr.th');
export const GET_RESPONSE_HEADER_KEY: unique symbol = Symbol.for('nextrush.getResponseHeader');
export const REMOVE_RESPONSE_HEADER_KEY: unique symbol = Symbol.for('nextrush.removeResponseHeader');

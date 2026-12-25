import type {
  HttpMethod,
  Middleware,
  ParamConstraintIR,
  ParamDescriptorIR,
  RouteHandler,
  RouteMetadata,
  SourceOrigin,
} from '@nextrush/types';
import { parseParamSegment, type ParamConstraintValidator } from './param-constraints';

export const NodeType = {
  STATIC: 0,
  PARAM: 1,
  WILDCARD: 2,
} as const;

export type NodeType = (typeof NodeType)[keyof typeof NodeType];

export const BIT_WILDCARD = 1 << 28;
export const BIT_DEEP = 1 << 29;

export { methodToId } from '@nextrush/http-codec/http';

export interface TrieNode {
  segment: string;
  type: NodeType;
  children: Map<string, TrieNode>;
  paramName?: string;
  constraint?: ParamConstraintIR;
  constraintKey?: string;
  constraintValidator?: ParamConstraintValidator;
  handlers: Map<HttpMethod, HandlerEntry>;
  getEntry?: HandlerEntry;
  postEntry?: HandlerEntry;
  wildcardChild?: TrieNode;
  paramChild?: TrieNode;
  constrainedParamChildren?: TrieNode[];
  constrainedParamMap?: Map<string, TrieNode>;
  depthMask?: number;
}

export interface PrecedenceKey {
  readonly ranks: readonly number[];
  readonly routeId: number;
  readonly wildcard: boolean;
}

export interface HandlerEntry {
  handler: RouteHandler;
  middleware: Middleware[];
  autoHead: boolean;
  autoHeadSource?: HandlerEntry;
  metadata?: RouteMetadata;
  routeId: number;
  routePattern: string;
  precedence?: PrecedenceKey;
  mountPrefix: string | undefined;
  mountOrdinal: number | undefined;
  params?: readonly ParamDescriptorIR[];
  isWildcard?: boolean;
  origin?: SourceOrigin;
  groupPrefix?: string;
  isAnyMethod?: boolean;
}

export type StaticRouteMap = Map<HttpMethod, Map<string, HandlerEntry>>;

export function createNode(
  segment: string,
  type: NodeType = NodeType.STATIC,
  depthMask = -1
): TrieNode {
  return {
    segment,
    type,
    children: new Map(),
    handlers: new Map(),
    depthMask,
  };
}

export function clearNode(node: TrieNode): void {
  node.children.clear();
  node.handlers.clear();
  node.getEntry = undefined;
  node.postEntry = undefined;
  node.paramChild = undefined;
  node.constrainedParamChildren = undefined;
  node.constrainedParamMap = undefined;
  node.wildcardChild = undefined;
  node.depthMask = -1;
}

export function parseSegments(path: string, caseSensitive = true): ParsedSegment[] {
  const normalized = path.startsWith('/') ? path.slice(1) : path;
  if (normalized === '') return [];

  const parts = normalized.split('/');
  const segments: ParsedSegment[] = [];

  for (const part of parts) {
    if (part.startsWith(':')) {
      const parsed = parseParamSegment(part, path);
      segments.push({
        segment: part,
        type: NodeType.PARAM,
        paramName: parsed.name,
      });
    } else if (part === '*') {
      segments.push({
        segment: '*',
        type: NodeType.WILDCARD,
      });
      break;
    } else {
      segments.push({
        segment: caseSensitive ? part : part.toLowerCase(),
        type: NodeType.STATIC,
      });
    }
  }

  return segments;
}

export interface ParsedSegment {
  segment: string;
  type: NodeType;
  paramName?: string;
}

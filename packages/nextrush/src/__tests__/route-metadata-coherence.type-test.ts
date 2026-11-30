import { describe, expect, it } from 'vitest';
import type { RouteMetadata as RendererRouteMetadata } from '@nextrush/types';
import type { RouteMetadata as ClassSubpathRouteMetadata, RouteDocMetadata } from '@nextrush/class';

describe('RouteMetadata cross-subpath coherence', () => {
  it('class RouteMetadata describes controller route definitions cleanly', () => {
    const classRoute: ClassSubpathRouteMetadata = {
      method: 'GET',
      path: '/users',
      handlerName: 'findAll',
      params: [],
      guards: [],
      interceptors: [],
      filters: [],
      middlewares: [],
      validations: [],
    };
    expect(classRoute.method).toBe('GET');
  });

  it('the renderer-facing RouteMetadata (from `.`) aligns with RouteDocMetadata', () => {
    const rendererShape: RendererRouteMetadata = {
      summary: 'List users',
      tags: ['users'],
      visibility: 'public',
    };
    const docShape: RouteDocMetadata = rendererShape;
    expect(docShape.summary).toBe('List users');
    // @ts-expect-error — renderer shape is not assignable to the class route-definition shape
    const asClassShape: ClassSubpathRouteMetadata = rendererShape;
    expect(asClassShape).toBeDefined();
  });
});

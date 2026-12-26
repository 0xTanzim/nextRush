import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteHandler } from '@nextrush/types';
import { createRouter, Router } from '../router';

describe('Router Edge Cases', () => {
  let router: Router;

  beforeEach(() => {
    router = createRouter();
  });

  describe('Special Characters in Paths', () => {


    it('should handle dots in path segments', () => {
      router.get('/api/v1.0/users', vi.fn<RouteHandler>());
      expect(router.match('GET', '/api/v1.0/users')).not.toBeNull();
    });


    it('should handle mixed special characters', () => {
      router.get('/api-v1_test.route~special', vi.fn<RouteHandler>());
      expect(router.match('GET', '/api-v1_test.route~special')).not.toBeNull();
    });
  });

  describe('Special Characters in Parameters', () => {


    it('should extract parameters with dots', () => {
      router.get('/files/:filename', vi.fn<RouteHandler>());
      const match = router.match('GET', '/files/document.pdf');
      expect(match?.params.filename).toBe('document.pdf');
    });


    it('should extract parameters with plus signs', () => {
      router.get('/calc/:expr', vi.fn<RouteHandler>());
      const match = router.match('GET', '/calc/1+2');
      expect(match?.params.expr).toBe('1+2');
    });
  });

  describe('Unicode and International Characters', () => {

    it('should handle cyrillic characters', () => {
      router.get('/привет/:имя', vi.fn<RouteHandler>());
      expect(router.match('GET', '/привет/мир')).not.toBeNull();
    });

    it('should handle arabic characters', () => {
      router.get('/مرحبا/:اسم', vi.fn<RouteHandler>());
      expect(router.match('GET', '/مرحبا/عالم')).not.toBeNull();
    });
  });

  describe('Deeply Nested Routes', () => {

    it('should handle 10 levels of nesting', () => {
      router.get('/1/2/3/4/5/6/7/8/9/10', vi.fn<RouteHandler>());
      expect(router.match('GET', '/1/2/3/4/5/6/7/8/9/10')).not.toBeNull();
    });


    it('should handle mixed static and param segments at depth', () => {
      router.get('/api/v1/users/:userId/posts/:postId/comments/:commentId/replies', vi.fn<RouteHandler>());
      const match = router.match('GET', '/api/v1/users/u1/posts/p2/comments/c3/replies');
      expect(match).not.toBeNull();
      expect(match?.params).toEqual({
        userId: 'u1',
        postId: 'p2',
        commentId: 'c3',
      });
    });
  });

  describe('Overlapping Routes', () => {

    it('should handle overlapping wildcards', () => {
      const apiHandler = vi.fn<RouteHandler>();
      const catchAllHandler = vi.fn<RouteHandler>();

      router.get('/api/*', apiHandler);
      router.get('/*', catchAllHandler);

      expect(router.match('GET', '/api/anything')?.handler).toBe(apiHandler);
      expect(router.match('GET', '/other/path')?.handler).toBe(catchAllHandler);
    });
  });

  describe('Empty and Edge Paths', () => {

    it('should handle empty string path', () => {
      router.get('', vi.fn<RouteHandler>());
      expect(router.match('GET', '/')).not.toBeNull();
    });

    it('should normalize multiple slashes', () => {
      router.get('/api/users', vi.fn<RouteHandler>());
      expect(router.match('GET', '/api//users')).not.toBeNull();
    });

    it('should handle paths ending with slash (non-strict)', () => {
      router.get('/users', vi.fn<RouteHandler>());
      expect(router.match('GET', '/users/')).not.toBeNull();
    });
  });

  describe('Wildcard Edge Cases', () => {
    it('should capture entire remaining path in wildcard', () => {
      router.get('/files/*', vi.fn<RouteHandler>());
      const match = router.match('GET', '/files/a/b/c/d/e.txt');
      expect(match?.params['*']).toBe('a/b/c/d/e.txt');
    });


    it('should not match wildcard if path ends at parent', () => {
      router.get('/files/*', vi.fn<RouteHandler>());
      expect(router.match('GET', '/files')).toBeNull();
    });
  });

  describe('Many Routes Performance', () => {

    it('should handle 100 param routes efficiently', () => {
      for (let i = 0; i < 100; i++) {
        router.get(`/entity${i}/:id`, vi.fn<RouteHandler>());
      }

      for (let i = 0; i < 100; i++) {
        const match = router.match('GET', `/entity${i}/123`);
        expect(match).not.toBeNull();
        expect(match?.params.id).toBe('123');
      }
    });
  });

  describe('Method Handling', () => {
    it('should differentiate GET and POST on same path', () => {
      const getHandler = vi.fn<RouteHandler>();
      const postHandler = vi.fn<RouteHandler>();

      router.get('/api/data', getHandler);
      router.post('/api/data', postHandler);

      expect(router.match('GET', '/api/data')?.handler).toBe(getHandler);
      expect(router.match('POST', '/api/data')?.handler).toBe(postHandler);
    });


    it('should return null for unregistered method', () => {
      router.get('/api/only-get', vi.fn<RouteHandler>());
      expect(router.match('DELETE', '/api/only-get')).toBeNull();
    });
  });

  describe('Route Chaining', () => {
    it('should support fluent API', () => {
      const result = router
        .get('/a', vi.fn<RouteHandler>())
        .post('/b', vi.fn<RouteHandler>())
        .put('/c', vi.fn<RouteHandler>())
        .delete('/d', vi.fn<RouteHandler>())
        .patch('/e', vi.fn<RouteHandler>())
        .head('/f', vi.fn<RouteHandler>())
        .options('/g', vi.fn<RouteHandler>());

      expect(result).toBe(router);
      expect(router.match('GET', '/a')).not.toBeNull();
      expect(router.match('POST', '/b')).not.toBeNull();
      expect(router.match('PUT', '/c')).not.toBeNull();
      expect(router.match('DELETE', '/d')).not.toBeNull();
      expect(router.match('PATCH', '/e')).not.toBeNull();
      expect(router.match('HEAD', '/f')).not.toBeNull();
      expect(router.match('OPTIONS', '/g')).not.toBeNull();
    });
  });

  describe('Prefix Edge Cases', () => {
    it('should handle prefix with trailing slash', () => {
      const r = createRouter({ prefix: '/api/' });
      r.get('/users', vi.fn<RouteHandler>());
      expect(r.match('GET', '/api/users')).not.toBeNull();
    });

    it('should handle prefix without leading slash', () => {
      const r = createRouter({ prefix: 'api' });
      r.get('/users', vi.fn<RouteHandler>());
      expect(r.match('GET', '/api/users')).not.toBeNull();
    });

    it('should handle nested prefixes', () => {
      const r = createRouter({ prefix: '/api/v1' });
      r.get('/users/:id', vi.fn<RouteHandler>());
      const match = r.match('GET', '/api/v1/users/123');
      expect(match).not.toBeNull();
      expect(match?.params.id).toBe('123');
    });
  });


  describe('mount() method (modular router mounting)', () => {
    it('should mount sub-router at prefix using mount()', () => {
      const subRouter = createRouter();
      subRouter.get('/items', vi.fn<RouteHandler>());
      subRouter.get('/items/:id', vi.fn<RouteHandler>());

      router.mount('/api', subRouter);

      expect(router.match('GET', '/api/items')).not.toBeNull();
      expect(router.match('GET', '/api/items/123')).not.toBeNull();
    });


    it('should support chaining', () => {
      const users = createRouter();
      users.get('/', vi.fn<RouteHandler>());

      const posts = createRouter();
      posts.get('/', vi.fn<RouteHandler>());

      router.mount('/users', users).mount('/posts', posts);

      expect(router.match('GET', '/users')).not.toBeNull();
      expect(router.match('GET', '/posts')).not.toBeNull();
    });

    it('should preserve route params from sub-router', () => {
      const subRouter = createRouter();
      subRouter.get('/:userId/posts/:postId', vi.fn<RouteHandler>());

      router.mount('/api', subRouter);

      const match = router.match('GET', '/api/123/posts/456');
      expect(match?.params.userId).toBe('123');
      expect(match?.params.postId).toBe('456');
    });

    it('should support nested mounting', () => {
      const deepRouter = createRouter();
      deepRouter.get('/deep', vi.fn<RouteHandler>());

      const midRouter = createRouter();
      midRouter.mount('/mid', deepRouter);

      router.mount('/top', midRouter);

      expect(router.match('GET', '/top/mid/deep')).not.toBeNull();
    });
  });
});

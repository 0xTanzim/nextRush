import { describe, expect, it } from 'vitest';
import { swaggerUiHtml } from '../docs-ui.js';

describe('swaggerUiHtml', () => {
  it('renders a Swagger UI page pointed at the spec URL', () => {
    const html = swaggerUiHtml('/openapi.json', 'My API');

    expect(html).toContain('<div id="swagger-ui"></div>');
    expect(html).toContain('swagger-ui-bundle.js');
    expect(html).toContain('url: "/openapi.json"');
    expect(html).toContain('My API');
  });

  it('preserves & in the spec URL (JS-string context, not HTML-escaped)', () => {
    const html = swaggerUiHtml('/openapi.json?v=1&flavor=full', 'API');

    expect(html).toContain('url: "/openapi.json?v=1&flavor=full"');
    expect(html).not.toContain('&amp;flavor');
  });
});

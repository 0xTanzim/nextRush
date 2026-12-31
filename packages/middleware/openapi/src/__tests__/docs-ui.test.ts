import { describe, expect, it } from 'vitest';
import { scalarUiHtml, swaggerUiHtml } from '../docs-ui.js';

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

  it('includes SHA-384 SRI integrity and crossorigin on default CDN assets', () => {
    const html = swaggerUiHtml('/openapi.json', 'My API');

    expect(html).toContain(
      'href="https://unpkg.com/swagger-ui-dist@5.31.0/swagger-ui.css" integrity="sha384-KX9Rx9vM1AmUNAn07bPAiZhFD4C8jdNgG6f5MRNvR+EfAxs2PmMFtUUazui7ryZQ" crossorigin="anonymous"'
    );
    expect(html).toContain(
      'src="https://unpkg.com/swagger-ui-dist@5.31.0/swagger-ui-bundle.js" integrity="sha384-cxafBeQ+zYROeFafGFxtFbnp1ICqeS9mG7+f0WWSHzhnrUvwg9Za5CCw6wgrHA7K" crossorigin="anonymous"'
    );
  });

  it('omits CDN SRI integrity and crossorigin when assetsBaseUrl is configured', () => {
    const html = swaggerUiHtml('/openapi.json', 'My API', { assetsBaseUrl: '/static/swagger' });

    expect(html).toContain('href="/static/swagger/swagger-ui.css"');
    expect(html).toContain('src="/static/swagger/swagger-ui-bundle.js"');
    expect(html).not.toContain('integrity=');
    expect(html).not.toContain('crossorigin=');
  });
});

describe('scalarUiHtml', () => {
  it('includes SHA-384 SRI integrity and crossorigin on default CDN script', () => {
    const html = scalarUiHtml('/openapi.json', 'My API');

    expect(html).toContain(
      'src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.40.0/dist/browser/standalone.js" integrity="sha384-u/N+3N6pIEeVXuHl0044cGfxEcIxJIqZ1ED0wZUypHj1v1mCDTc2rO1iVOo57KJD" crossorigin="anonymous"'
    );
  });

  it('omits CDN SRI integrity and crossorigin when assetsBaseUrl is configured', () => {
    const html = scalarUiHtml('/openapi.json', 'My API', { assetsBaseUrl: '/static/scalar' });

    expect(html).toContain('src="/static/scalar/scalar-api-reference.js"');
    expect(html).not.toContain('integrity=');
    expect(html).not.toContain('crossorigin=');
  });
});

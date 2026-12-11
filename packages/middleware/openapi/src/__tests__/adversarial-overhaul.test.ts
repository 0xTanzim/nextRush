import { describe, expect, it } from 'vitest';
import { swaggerUiHtml } from '../docs-ui.js';

describe('Adversarial overhaul — Swagger UI script breakout XSS (AO-03)', () => {
  it('escapes </script> and HTML-significant characters inside JS string literal', () => {
    const payload = '/openapi.json"</script><script>alert(1)</script>';
    const html = swaggerUiHtml(payload, 'API <script>x</script>');

    expect(html).not.toContain('</script><script>alert(1)</script>');
    expect(html).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e');
    expect(html).not.toContain('API <script>x</script>');
    expect(html).toContain('API &lt;script&gt;x&lt;/script&gt;');
  });

  it('escapes U+2028 and U+2029 line separators in specUrl', () => {
    const html = swaggerUiHtml('/spec\u2028alert(1)\u2029.json', 'Docs');
    expect(html).not.toContain('\u2028');
    expect(html).not.toContain('\u2029');
    expect(html).toContain('\\u2028');
    expect(html).toContain('\\u2029');
  });
});

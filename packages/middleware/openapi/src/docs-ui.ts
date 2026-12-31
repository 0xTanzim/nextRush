import type { Context } from '@nextrush/types';
import { escapeHtml } from '@nextrush/http-codec/text';
import type { OpenApiDocsUiPreset } from './types.js';

const SWAGGER_CDN_BASE = 'https://unpkg.com/swagger-ui-dist@5.31.0';
const SWAGGER_CSS_SRI = 'sha384-KX9Rx9vM1AmUNAn07bPAiZhFD4C8jdNgG6f5MRNvR+EfAxs2PmMFtUUazui7ryZQ';
const SWAGGER_JS_SRI = 'sha384-cxafBeQ+zYROeFafGFxtFbnp1ICqeS9mG7+f0WWSHzhnrUvwg9Za5CCw6wgrHA7K';
const SCALAR_CDN_SCRIPT = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.40.0/dist/browser/standalone.js';
const SCALAR_JS_SRI = 'sha384-u/N+3N6pIEeVXuHl0044cGfxEcIxJIqZ1ED0wZUypHj1v1mCDTc2rO1iVOo57KJD';

function safeJsonLiteral(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export interface DocsHtmlRenderOptions {
  readonly ui?: OpenApiDocsUiPreset;
  readonly assetsBaseUrl?: string;
  readonly nonce?: string;
  readonly ctx?: Context;
}

function trimTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

function nonceAttr(nonce: string | undefined): string {
  if (!nonce) return '';
  return ` nonce="${escapeHtml(nonce)}"`;
}

export function swaggerUiHtml(
  specUrl: string,
  title: string,
  options?: { readonly assetsBaseUrl?: string; readonly nonce?: string }
): string {
  const safeTitle = escapeHtml(title);
  const specLiteral = safeJsonLiteral(specUrl);
  const base = options?.assetsBaseUrl ? trimTrailingSlash(options.assetsBaseUrl) : SWAGGER_CDN_BASE;
  const cssHref = escapeHtml(`${base}/swagger-ui.css`);
  const scriptSrc = escapeHtml(`${base}/swagger-ui-bundle.js`);
  const nonce = nonceAttr(options?.nonce);
  const cssIntegrity = options?.assetsBaseUrl ? '' : ` integrity="${SWAGGER_CSS_SRI}" crossorigin="anonymous"`;
  const scriptIntegrity = options?.assetsBaseUrl ? '' : ` integrity="${SWAGGER_JS_SRI}" crossorigin="anonymous"`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — API Reference</title>
  <link rel="stylesheet" href="${cssHref}"${cssIntegrity} />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="${scriptSrc}"${scriptIntegrity}${nonce}></script>
  <script${nonce}>
    window.ui = SwaggerUIBundle({ url: ${specLiteral}, dom_id: '#swagger-ui' });
  </script>
</body>
</html>`;
}

export function scalarUiHtml(
  specUrl: string,
  title: string,
  options?: { readonly assetsBaseUrl?: string; readonly nonce?: string }
): string {
  const safeTitle = escapeHtml(title);
  const safeSpec = escapeHtml(specUrl);
  const scriptSrc = options?.assetsBaseUrl
    ? escapeHtml(`${trimTrailingSlash(options.assetsBaseUrl)}/scalar-api-reference.js`)
    : SCALAR_CDN_SCRIPT;
  const scriptIntegrity = options?.assetsBaseUrl ? '' : ` integrity="${SCALAR_JS_SRI}" crossorigin="anonymous"`;
  const nonce = nonceAttr(options?.nonce);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — API Reference</title>
</head>
<body>
  <script id="api-reference" data-url="${safeSpec}"${nonce}></script>
  <script src="${scriptSrc}"${scriptIntegrity}${nonce}></script>
</body>
</html>`;
}

export function renderDocsHtml(
  specUrl: string,
  title: string,
  options: DocsHtmlRenderOptions = {}
): string | undefined {
  const preset = options.ui ?? 'swagger';
  if (preset === 'none') return undefined;
  if (typeof preset === 'object' && typeof preset.html === 'function') {
    return preset.html(specUrl, options.ctx);
  }
  if (preset === 'scalar') {
    return scalarUiHtml(specUrl, title, {
      ...(options.assetsBaseUrl !== undefined ? { assetsBaseUrl: options.assetsBaseUrl } : {}),
      ...(options.nonce !== undefined ? { nonce: options.nonce } : {}),
    });
  }
  return swaggerUiHtml(specUrl, title, {
    ...(options.assetsBaseUrl !== undefined ? { assetsBaseUrl: options.assetsBaseUrl } : {}),
    ...(options.nonce !== undefined ? { nonce: options.nonce } : {}),
  });
}

/**
 * Ergonomic response helpers for HTML views, OAuth redirects, and plain text.
 */
export function html(markup: string, status = 200, headers?: Record<string, string>): Response {
  return new Response(markup, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
}

export function redirect(location: string, status: 301 | 302 | 303 | 307 | 308 = 302): Response {
  return new Response(null, {
    status,
    headers: { location },
  });
}

export function text(content: string, status = 200, headers?: Record<string, string>): Response {
  return new Response(content, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...headers },
  });
}

export function download(
  data: Buffer | Uint8Array | string,
  filename: string,
  contentType = 'application/octet-stream',
): Response {
  const safeName = filename.replace(/["\r\n]/g, '');
  const body =
    typeof data === 'string'
      ? data
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Response(body as BodyInit, {
    status: 200,
    headers: {
      'content-type': contentType,
      'content-disposition': `attachment; filename="${safeName}"`,
    },
  });
}

/**
 * Lightweight built-in HTML template renderer (supports {{key}} interpolation with HTML escaping).
 * For full EJS views, call `html(await ejs.renderFile(viewPath, data))`.
 */
export function renderTemplate(template: string, data: Record<string, unknown>): Response {
  const rendered = template.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_m, key: string) => {
    const val = data[key];
    if (val === undefined || val === null) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  });
  return html(rendered);
}

export function swaggerUiHtml(specUrl = '/openapi.json', title = 'SpireJS API Docs'): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.onload = () => {
      SwaggerUIBundle({ url: ${JSON.stringify(specUrl)}, dom_id: '#swagger-ui' });
    };
  </script>
</body>
</html>`;
}

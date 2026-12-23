/**
 * Serves the small startup asset bundle (saya-boot.zip) stored in Cloudflare KV (SAYA_KV).
 * Validates same-origin to prevent hotlinking and sets an ETag so updates propagate cleanly.
 */
function isSameOrigin(request) {
  const sfs = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (sfs && sfs !== 'same-origin') return false;
  const reqOrigin = new URL(request.url).origin;
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== reqOrigin) return false;
    } catch {
      return false;
    }
  }
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      if (new URL(referer).origin !== reqOrigin) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function computeEtag(buf) {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  const hex = Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `"boot-${buf.byteLength}-${hex}"`;
}

export async function onRequestGet({ request, env }) {
  if (!isSameOrigin(request)) {
    return new Response(JSON.stringify({ error: 'Acesso permitido apenas pelo próprio site.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  if (!env || !env.SAYA_KV) {
    return new Response(JSON.stringify({ error: 'KV binding SAYA_KV unavailable' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const data = await env.SAYA_KV.get('boot_zip', { type: 'arrayBuffer' });
  if (!data || data.byteLength === 0) {
    return new Response(JSON.stringify({ error: 'boot_zip not uploaded yet' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const etag = await computeEtag(data);
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, 'Cache-Control': 'public, max-age=300, must-revalidate' },
    });
  }

  return new Response(data, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(data.byteLength),
      ETag: etag,
      'Cache-Control': 'public, max-age=300, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

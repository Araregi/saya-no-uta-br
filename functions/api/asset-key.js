/**
 * Cloudflare Pages Function: /api/asset-key
 * Entrega a chave AES-256-GCM (hex) armazenada no KV SAYA_KV (asset_key_hex)
 * somente para requisições originadas do próprio site.
 */

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function isSameOrigin(request) {
  const sfs = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (sfs && sfs !== 'same-origin') return false;
  const reqUrl = new URL(request.url);
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== reqUrl.origin) return false;
    } catch {
      return false;
    }
  }
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      if (new URL(referer).origin !== reqUrl.origin) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function onRequestGet({ request, env }) {
  if (!isSameOrigin(request)) {
    return jsonResp({ error: 'Acesso permitido apenas pelo próprio site.' }, 403);
  }
  if (!env.SAYA_KV) {
    return jsonResp({ error: 'KV SAYA_KV não configurado.' }, 500);
  }
  const keyHex = ((await env.SAYA_KV.get('asset_key_hex')) || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(keyHex)) {
    return jsonResp({ error: 'Chave de descriptografia não configurada no KV.' }, 404);
  }
  return jsonResp({ keyHex, format: 'SAYAE001' });
}

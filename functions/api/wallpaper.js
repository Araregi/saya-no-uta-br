/**
 * Cloudflare Pages Function: /api/wallpaper
 * Binding necessário no Cloudflare Pages: KV Namespace com nome SAYA_KV
 * Chave no KV:
 *   - splash_wallpaper      : binário da imagem (JPEG, PNG ou WebP, máx. 4 MB)
 *   - admin_password_hash   : SHA-256 em hex da senha de admin
 */

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 4 * 1024 * 1024;
const KV_KEY = 'splash_wallpaper';
const RL_MAX_FAILS = 8;
const RL_TTL_SEC = 600;

async function sha256Hex(input) {
  const data = input instanceof ArrayBuffer || ArrayBuffer.isView(input)
    ? input
    : new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyAdminPassword(supplied, stored) {
  const s = String(stored || '').trim();
  if (s.startsWith('pbkdf2$')) {
    const parts = s.split('$');
    if (parts.length !== 4) return false;
    const iters = parseInt(parts[1], 10);
    const saltHex = parts[2].toLowerCase();
    const expectedHex = parts[3].toLowerCase();
    if (!Number.isFinite(iters) || iters < 10000 || iters > 500000) return false;
    if (!/^[0-9a-f]{16,64}$/.test(saltHex) || !/^[0-9a-f]{64}$/.test(expectedHex)) return false;
    const salt = new Uint8Array(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)));
    const keyMat = await crypto.subtle.importKey('raw', new TextEncoder().encode(supplied), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters }, keyMat, 256);
    const gotHex = Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return timingSafeEqual(gotHex, expectedHex);
  }
  const suppliedHash = await sha256Hex(supplied);
  return timingSafeEqual(suppliedHash, s.toLowerCase());
}

async function getRateLimitKey(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const hash = await sha256Hex(`rl:${ip}`);
  return `admin_rl_${hash.slice(0, 16)}`;
}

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

async function checkAdminAuth(request, env) {
  if (!env.SAYA_KV) {
    return jsonResp({ error: 'KV namespace SAYA_KV não configurado no Cloudflare Pages.' }, 500);
  }
  const storedHash = (await env.SAYA_KV.get('admin_password_hash')) || '';
  if (!storedHash) {
    return jsonResp({ error: 'Chave admin_password_hash não encontrada no KV SAYA_KV.' }, 500);
  }
  const rlKey = await getRateLimitKey(request);
  const failCount = parseInt((await env.SAYA_KV.get(rlKey)) || '0', 10) || 0;
  if (failCount >= RL_MAX_FAILS) {
    return jsonResp({ error: 'Muitas tentativas incorretas. Aguarde 10 minutos.' }, 429);
  }
  const supplied = request.headers.get('x-admin-password') || '';
  if (!supplied || supplied.length > 256) {
    return jsonResp({ error: 'Senha obrigatória ou longa demais.' }, 401);
  }
  if (!(await verifyAdminPassword(supplied, storedHash))) {
    await env.SAYA_KV.put(rlKey, String(failCount + 1), { expirationTtl: RL_TTL_SEC });
    return jsonResp({ error: 'Senha incorreta.' }, 401);
  }
  if (failCount > 0) await env.SAYA_KV.delete(rlKey);
  return null;
}

export async function onRequestGet({ request, env }) {
  if (!env.SAYA_KV) {
    return new Response('Not configured', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const { value, metadata } = await env.SAYA_KV.getWithMetadata(KV_KEY, 'arrayBuffer');
  if (!value || !value.byteLength) {
    return new Response('No custom wallpaper', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const contentType = (metadata && ALLOWED_TYPES.has(metadata.contentType))
    ? metadata.contentType
    : 'image/jpeg';
  const etag = `W/"${(await sha256Hex(value)).slice(0, 16)}"`;
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'public, max-age=300, must-revalidate' } });
  }
  return new Response(value, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(value.byteLength),
      'Cache-Control': 'public, max-age=300, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
    },
  });
}

export async function onRequestPost({ request, env }) {
  const authErr = await checkAdminAuth(request, env);
  if (authErr) return authErr;

  const ctHeader = (request.headers.get('content-type') || '').toLowerCase();
  let buf;
  let mime = '';

  if (ctHeader.includes('multipart/form-data')) {
    let form;
    try {
      form = await request.formData();
    } catch {
      return jsonResp({ error: 'Formulário inválido.' }, 400);
    }
    const file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') {
      return jsonResp({ error: 'Envie uma imagem no campo "file".' }, 400);
    }
    mime = String(file.type || '').toLowerCase();
    buf = await file.arrayBuffer();
  } else {
    mime = ctHeader.split(';')[0].trim();
    buf = await request.arrayBuffer();
  }

  if (!ALLOWED_TYPES.has(mime)) {
    return jsonResp({ error: 'Formato não permitido. Use JPEG, PNG ou WebP.' }, 400);
  }
  if (!buf || !buf.byteLength) {
    return jsonResp({ error: 'Arquivo vazio.' }, 400);
  }
  if (buf.byteLength > MAX_BYTES) {
    return jsonResp({ error: 'Imagem muito grande (máximo 4 MB).' }, 400);
  }

  await env.SAYA_KV.put(KV_KEY, buf, {
    metadata: { contentType: mime, updatedAt: new Date().toISOString() },
  });

  return jsonResp({ ok: true, contentType: mime, size: buf.byteLength });
}

export async function onRequestDelete({ request, env }) {
  const authErr = await checkAdminAuth(request, env);
  if (authErr) return authErr;
  await env.SAYA_KV.delete(KV_KEY);
  return jsonResp({ ok: true });
}

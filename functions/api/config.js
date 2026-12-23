/**
 * Cloudflare Pages Function: /api/config
 * Binding necessário no Cloudflare Pages: KV Namespace com nome SAYA_KV
 * Chaves no KV:
 *   - admin_password_hash : SHA-256 em hex da senha de admin
 *   - zip_url             : URL pública HTTPS do saya-assets.zip(.enc)
 *   - asset_key_hex       : Chave AES-256-GCM (64 chars hex) para arquivos SAYAE001
 */

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

const ALLOWED_HOST_SUFFIXES = [
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  '.r2.dev',
  '.cloudflarestorage.com',
  '.pages.dev',
];

function isAllowedHost(hostname) {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1') return true;
  return ALLOWED_HOST_SUFFIXES.some((s) => (s.startsWith('.') ? h.endsWith(s) : h === s));
}

function validateZipUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(isLocal && u.protocol === 'http:')) {
    return null;
  }
  if (!isAllowedHost(u.hostname)) {
    return null;
  }
  return u.toString();
}

const RL_MAX_FAILS = 8;
const RL_TTL_SEC = 600;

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

export async function onRequestGet({ env }) {
  if (!env.SAYA_KV) {
    return jsonResp({ zipUrl: '', encrypted: false, hasAssetKey: false, useProxy: false, source: 'none', kvBound: false });
  }
  const [zipUrlRaw, keyHexRaw] = await Promise.all([
    env.SAYA_KV.get('zip_url'),
    env.SAYA_KV.get('asset_key_hex'),
  ]);
  const zipUrl = (zipUrlRaw || '').trim();
  const hasAssetKey = /^[0-9a-f]{64}$/i.test((keyHexRaw || '').trim());
  const encrypted = zipUrl.toLowerCase().endsWith('.enc') || hasAssetKey;
  const useProxy = Boolean(zipUrl && zipUrl.includes('github.com/'));
  return jsonResp({ zipUrl, encrypted, hasAssetKey, useProxy, source: 'kv', kvBound: true });
}

export async function onRequestPost({ request, env }) {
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
  if (failCount > 0) {
    await env.SAYA_KV.delete(rlKey);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResp({ error: 'JSON inválido.' }, 400);
  }

  const rawUrl = String(body?.zipUrl || '').trim();
  if (rawUrl.length > 2048) return jsonResp({ error: 'URL longa demais.' }, 400);
  const cleanUrl = validateZipUrl(rawUrl);
  if (!cleanUrl) {
    return jsonResp({ error: 'URL inválida ou host não permitido (use GitHub Releases ou R2/Pages em HTTPS).' }, 400);
  }

  let validatedKeyHex = '';
  if (body?.assetKeyHex) {
    const keyHex = String(body.assetKeyHex).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(keyHex)) {
      return jsonResp({ error: 'assetKeyHex inválida (esperado 64 chars hex).' }, 400);
    }
    validatedKeyHex = keyHex;
  }

  await env.SAYA_KV.put('zip_url', cleanUrl);
  if (validatedKeyHex) {
    await env.SAYA_KV.put('asset_key_hex', validatedKeyHex);
  }

  return jsonResp({ ok: true, zipUrl: cleanUrl });
}

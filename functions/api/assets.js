/**
 * Cloudflare Pages Function: /api/assets
 * Proxy de streaming para GitHub Releases (resolve CORS e suporta repositório privado via env.GH_TOKEN).
 * Lê zip_url do KV SAYA_KV e faz stream direto do corpo da resposta sem carregar o arquivo na RAM.
 */

const ALLOWED_PROXY_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

function isSameOriginFetch(request) {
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

function parseGitHubReleaseUrl(parsedUrl) {
  if (parsedUrl.hostname.toLowerCase() !== 'github.com') return null;
  const m = parsedUrl.pathname.match(/^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/);
  if (!m) return null;
  return {
    owner: decodeURIComponent(m[1]),
    repo: decodeURIComponent(m[2]),
    tag: decodeURIComponent(m[3]),
    filename: decodeURIComponent(m[4]),
  };
}

async function fetchPrivateReleaseAsset(ghInfo, token, rangeHeader) {
  const apiHeaders = {
    'User-Agent': 'saya-no-uta-br-proxy/1.0',
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const relUrl = `https://api.github.com/repos/${encodeURIComponent(ghInfo.owner)}/${encodeURIComponent(ghInfo.repo)}/releases/tags/${encodeURIComponent(ghInfo.tag)}`;
  const relRes = await fetch(relUrl, { method: 'GET', headers: apiHeaders });
  if (!relRes.ok) {
    return new Response(`Falha ao consultar Release privada no GitHub (HTTP ${relRes.status}).`, {
      status: relRes.status === 404 ? 404 : 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const relData = await relRes.json();
  const asset = Array.isArray(relData?.assets)
    ? relData.assets.find((a) => a && a.name === ghInfo.filename)
    : null;
  if (!asset || !asset.url) {
    return new Response(`Arquivo "${ghInfo.filename}" não encontrado na Release "${ghInfo.tag}".`, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  // Ask GitHub API for the signed temporary download URL without forwarding Authorization to S3/CDN
  const assetRes = await fetch(asset.url, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      'User-Agent': 'saya-no-uta-br-proxy/1.0',
      Accept: 'application/octet-stream',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });

  if (assetRes.status >= 300 && assetRes.status < 400) {
    const loc = assetRes.headers.get('location');
    if (!loc) {
      return new Response('Redirecionamento vazio do GitHub.', { status: 502 });
    }
    const locUrl = new URL(loc);
    if (locUrl.protocol !== 'https:' || !ALLOWED_PROXY_HOSTS.has(locUrl.hostname.toLowerCase())) {
      return new Response('Host de redirecionamento não permitido.', { status: 403 });
    }
    const cdnHeaders = { 'User-Agent': 'saya-no-uta-br-proxy/1.0' };
    if (rangeHeader) cdnHeaders['Range'] = rangeHeader;
    return fetch(locUrl.toString(), { method: 'GET', redirect: 'follow', headers: cdnHeaders });
  }

  return assetRes;
}

export async function onRequestGet({ request, env }) {
  if (!isSameOriginFetch(request)) {
    return new Response('Forbidden', { status: 403 });
  }
  if (!env.SAYA_KV) {
    return new Response('KV SAYA_KV não configurado.', { status: 500 });
  }

  const zipUrl = ((await env.SAYA_KV.get('zip_url')) || '').trim();
  if (!zipUrl) {
    return new Response('Nenhuma URL de assets configurada no KV.', { status: 404 });
  }

  let parsed;
  try {
    parsed = new URL(zipUrl);
  } catch {
    return new Response('URL de assets inválida no KV.', { status: 500 });
  }
  if (parsed.protocol !== 'https:') {
    return new Response('Apenas HTTPS é permitido.', { status: 400 });
  }
  if (!ALLOWED_PROXY_HOSTS.has(parsed.hostname.toLowerCase())) {
    return new Response('Host de origem não permitido para proxy.', { status: 403 });
  }

  const range = request.headers.get('range');
  const ghToken = (env.GH_TOKEN || '').trim();
  const ghInfo = ghToken ? parseGitHubReleaseUrl(parsed) : null;

  let upstream;
  if (ghToken && ghInfo) {
    upstream = await fetchPrivateReleaseAsset(ghInfo, ghToken, range);
    if (!upstream.ok && upstream.status !== 206 && upstream.headers.get('content-type')?.startsWith('text/plain')) {
      return upstream;
    }
  } else {
    const upstreamHeaders = {
      'User-Agent': 'saya-no-uta-br-proxy/1.0',
    };
    if (range) upstreamHeaders['Range'] = range;
    upstream = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: upstreamHeaders,
    });
  }

  if (!upstream.ok && upstream.status !== 206) {
    return new Response(`Falha ao buscar assets na origem (HTTP ${upstream.status}).`, {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const headers = new Headers();
  headers.set('Content-Type', 'application/octet-stream');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  const len = upstream.headers.get('content-length');
  if (len) headers.set('Content-Length', len);
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) headers.set('Content-Range', contentRange);

  return new Response(upstream.body, {
    status: upstream.status,
    headers,
  });
}

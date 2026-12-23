/**
 * Cloudflare Pages Function: /api/apk
 * Resolve e faz stream automático dos APKs gerados no GitHub Actions.
 * Suporta ?variant=full (apk-offline -> fallback apk-latest) e ?variant=lite (apk-offline-lite).
 * Em ?info=1 sem variant, retorna metadados de ambos os APKs para a tela de download mobile.
 */

const DEFAULT_OWNER = 'Araregi';
const DEFAULT_REPO = 'saya-no-uta-br';
const DEFAULT_TAG = 'apk-latest';
const DEFAULT_FILENAME = 'saya-no-uta.apk';
const OFFLINE_TAG = 'apk-offline';
const OFFLINE_FILENAME = 'saya-no-uta-offline.apk';
const LITE_TAG = 'apk-offline-lite';
const LITE_FILENAME = 'saya-no-uta-offline-lite.apk';

function directReleaseUrl(owner, repo, tag, filename) {
  return `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`;
}

async function fetchReleaseApkFromApi(owner, repo, tag, filename, headers, token) {
  try {
    const relRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/tags/${tag}`, {
      headers,
      cf: { cacheTtl: 180, cacheEverything: true },
    });
    if (!relRes.ok) {
      return { ok: false, status: relRes.status, error: `Release ${tag} ainda não publicada no GitHub.` };
    }
    const rel = await relRes.json();
    const asset =
      (rel.assets || []).find((a) => a.name === filename) ||
      (rel.assets || []).find((a) => String(a.name || '').endsWith('.apk'));
    if (!asset) {
      return { ok: false, status: 404, error: `Nenhum arquivo .apk encontrado na release ${tag}.` };
    }
    return {
      ok: true,
      tag: rel.tag_name || tag,
      name: asset.name,
      size: Number(asset.size || 0),
      updatedAt: asset.updated_at || rel.published_at || '',
      downloadUrl: asset.url,
      browserUrl: asset.browser_download_url,
      token,
      source: 'api',
    };
  } catch {
    return { ok: false, status: 502, error: `Falha temporária ao consultar ${tag} na API do GitHub.` };
  }
}

async function probeDirectReleaseApk(owner, repo, tag, filename) {
  try {
    const browserUrl = directReleaseUrl(owner, repo, tag, filename);
    const res = await fetch(browserUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': 'saya-no-uta-br-apk-proxy/1.0' },
      redirect: 'follow',
      cf: { cacheTtl: 180, cacheEverything: true },
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Release ${tag} indisponível no momento.` };
    }
    const size = Number(res.headers.get('content-length') || 0);
    return {
      ok: true,
      tag,
      name: filename,
      size: Number.isFinite(size) && size > 0 ? size : 0,
      updatedAt: res.headers.get('last-modified') || '',
      downloadUrl: '',
      browserUrl,
      token: '',
      source: 'direct',
    };
  } catch {
    return { ok: false, status: 502, error: `Falha ao verificar ${tag} diretamente.` };
  }
}

function buildHeaders(token) {
  const headers = {
    'User-Agent': 'saya-no-uta-br-apk-proxy/1.0',
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function findApkAssetForCandidates(env, candidates) {
  const owner = env.GH_OWNER || DEFAULT_OWNER;
  const repo = env.GH_REPO || DEFAULT_REPO;
  const token = env.GH_TOKEN || '';
  const headers = buildHeaders(token);

  let lastErr = { ok: false, status: 404, error: 'Nenhum APK publicado no GitHub.' };
  for (const c of candidates) {
    const apiRes = await fetchReleaseApkFromApi(owner, repo, c.tag, c.filename, headers, token);
    if (apiRes.ok) return apiRes;
    lastErr = apiRes;

    // If API failed (e.g. 403/429 rate limit or temporary hiccup), try direct Release CDN URL
    // before falling back to a lower-priority candidate.
    if (apiRes.status !== 404) {
      const directRes = await probeDirectReleaseApk(owner, repo, c.tag, c.filename);
      if (directRes.ok) return directRes;
    }
  }
  return lastErr;
}

function getCandidates(env, variant) {
  if (variant === 'lite') {
    return [{ tag: env.APK_LITE_TAG || LITE_TAG, filename: env.APK_LITE_FILENAME || LITE_FILENAME }];
  }
  if (env.APK_RELEASE_TAG) {
    return [{ tag: env.APK_RELEASE_TAG, filename: env.APK_FILENAME || DEFAULT_FILENAME }];
  }
  return [
    { tag: OFFLINE_TAG, filename: OFFLINE_FILENAME },
    { tag: DEFAULT_TAG, filename: env.APK_FILENAME || DEFAULT_FILENAME },
  ];
}

function serializeInfo(info, variant) {
  if (!info.ok) {
    return { available: false, error: info.error };
  }
  return {
    available: true,
    url: `/api/apk?variant=${variant}`,
    tag: info.tag,
    name: info.name,
    size: info.size,
    updatedAt: info.updatedAt,
  };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const wantInfo = url.searchParams.get('info') === '1';
  const rawVariant = (url.searchParams.get('variant') || '').toLowerCase();
  const variant = rawVariant === 'lite' ? 'lite' : rawVariant === 'full' ? 'full' : '';

  if (env.APK_URL && wantInfo && (!variant || variant === 'full')) {
    const body = variant === 'full'
      ? { available: true, url: env.APK_URL, direct: true }
      : {
          available: true,
          url: env.APK_URL,
          direct: true,
          full: { available: true, url: env.APK_URL, direct: true },
          lite: { available: false },
        };
    return new Response(JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  try {
    if (wantInfo && !variant) {
      const [fullInfo, liteInfo] = await Promise.all([
        findApkAssetForCandidates(env, getCandidates(env, 'full')),
        findApkAssetForCandidates(env, getCandidates(env, 'lite')),
      ]);
      const full = serializeInfo(fullInfo, 'full');
      const lite = serializeInfo(liteInfo, 'lite');
      const primary = full.available ? full : lite;

      return new Response(
        JSON.stringify({
          available: Boolean(primary.available),
          url: primary.available ? primary.url : '',
          tag: primary.tag || '',
          name: primary.name || '',
          size: primary.size || 0,
          updatedAt: primary.updatedAt || '',
          full,
          lite,
        }),
        {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': (full.available && lite.available) ? 'public, max-age=180' : 'no-store',
          },
        }
      );
    }

    const chosenVariant = variant || 'full';
    const info = await findApkAssetForCandidates(env, getCandidates(env, chosenVariant));
    if (!info.ok) {
      if (wantInfo) {
        return new Response(JSON.stringify(serializeInfo(info, chosenVariant)), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      if (env.APK_URL && chosenVariant === 'full') return Response.redirect(env.APK_URL, 302);
      return new Response(info.error, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    if (wantInfo) {
      return new Response(JSON.stringify(serializeInfo(info, chosenVariant)), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=180' },
      });
    }

    const dlHeaders = {
      'User-Agent': 'saya-no-uta-br-apk-proxy/1.0',
      Accept: 'application/octet-stream',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    let upstream;
    if (info.token && info.downloadUrl) {
      // Request signed temporary download URL without forwarding Authorization to S3/CDN
      const apiRes = await fetch(info.downloadUrl, {
        headers: { ...dlHeaders, Authorization: `Bearer ${info.token}` },
        redirect: 'manual',
      });
      const loc = apiRes.headers.get('location');
      if (apiRes.status >= 300 && apiRes.status < 400 && loc) {
        const locUrl = new URL(loc);
        if (locUrl.protocol !== 'https:') {
          return new Response('Redirecionamento inválido do upstream.', { status: 502 });
        }
        upstream = await fetch(locUrl.toString(), {
          headers: { 'User-Agent': 'saya-no-uta-br-apk-proxy/1.0' },
          redirect: 'follow',
        });
      } else {
        upstream = apiRes;
      }
    } else {
      upstream = await fetch(info.browserUrl, {
        headers: { 'User-Agent': 'saya-no-uta-br-apk-proxy/1.0' },
        redirect: 'follow',
      });
    }

    if (!upstream.ok || !upstream.body) {
      return new Response('Não foi possível baixar o APK no momento.', { status: 502 });
    }

    const fallbackName = chosenVariant === 'lite' ? LITE_FILENAME : DEFAULT_FILENAME;
    const outHeaders = new Headers();
    outHeaders.set('Content-Type', 'application/vnd.android.package-archive');
    outHeaders.set('Content-Disposition', `attachment; filename="${info.name || fallbackName}"`);
    outHeaders.set('Cache-Control', 'no-store');
    if (info.size > 0) outHeaders.set('Content-Length', String(info.size));
    return new Response(upstream.body, { status: 200, headers: outHeaders });
  } catch {
    return new Response(
      wantInfo ? JSON.stringify({ available: false, error: 'Erro ao consultar APK.' }) : 'Erro interno ao buscar APK.',
      {
        status: wantInfo ? 200 : 500,
        headers: { 'Content-Type': wantInfo ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8' },
      }
    );
  }
}

/**
 * Cloudflare Pages Middleware:
 * Bloqueia acesso de fora do Brasil usando o header nativo da Cloudflare (cf-ipcountry / request.cf.country).
 * Permite localhost/ambiente local sem header de país para testes.
 * Permite apenas crawlers de preview de link (Discord, WhatsApp, Telegram, Twitter/X, etc.)
 * em rotas públicas de metadados (HTML inicial e imagem de capa) para que os embeds funcionem.
 */
const PREVIEW_BOT_RE =
  /Discordbot|Twitterbot|facebookexternalhit|WhatsApp|TelegramBot|Slackbot|LinkedInBot|Pinterest|SkypeUriPreview/i;

function isPreviewAsset(pathname) {
  return (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/wallpaper.jpg' ||
    pathname === '/favicon.ico' ||
    pathname.startsWith('/icons/')
  );
}

export async function onRequest(context) {
  const { request, next } = context;
  const url = new URL(request.url);

  // Permite testes locais
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return next();
  }

  // Permite que bots de preview leiam as meta tags OG/Twitter e a imagem de capa
  // (Discord e outros rodam de servidores nos EUA, fora do Brasil).
  const ua = request.headers.get('user-agent') || '';
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    PREVIEW_BOT_RE.test(ua) &&
    isPreviewAsset(url.pathname)
  ) {
    return next();
  }

  const country = (
    request.cf?.country ||
    request.headers.get('cf-ipcountry') ||
    ''
  ).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);

  // Se a Cloudflare identificou um país diferente de BR, bloqueia com 403
  if (country && country !== 'BR') {
    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Acesso Restrito</title>
  <style>
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #090609; color: #f3edf0; font-family: system-ui, sans-serif; padding: 20px; text-align: center;
    }
    .box {
      max-width: 420px; padding: 28px 24px; border-radius: 16px;
      background: #140f15; border: 1px solid rgba(184, 41, 63, 0.45);
    }
    h1 { margin: 0 0 10px; font-size: 1.4rem; color: #ff6b81; }
    p { margin: 0; color: #b0a3ab; line-height: 1.5; font-size: 0.95rem; }
  </style>
</head>
<body>
  <div class="box">
    <h1>Acesso disponível apenas no Brasil</h1>
    <p>Este conteúdo está restrito a conexões originadas no Brasil (BR). Região detectada: <strong>${country}</strong>.</p>
  </div>
</body>
</html>`;
    return new Response(html, {
      status: 403,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  return next();
}

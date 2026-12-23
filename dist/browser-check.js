/**
 * Verificação robusta de navegador (feature detection real + WebView/in-app + cota).
 * Roda antes do app.js e expõe window.__SAYA_BROWSER_CHECK__ (Promise) e
 * window.__SAYA_BROWSER_INFO__.
 */
(function () {
  const ua = navigator.userAgent || '';

  const isNativeApp = Boolean(window.__SAYA_OFFLINE_APK__ === true || (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) || /SayaNoUtaApp/i.test(ua));
  const isInAppBrowser = !isNativeApp && /(Instagram|FBAN|FBAV|FB_IAB|TikTok|BytedanceWebview|musical_ly|Twitter|X-WebView|Line\/|MicroMessenger|KAKAOTALK|Snapchat|Pinterest|Telegram|Discord|WhatsApp|Reddit|LinkedInApp|wv\))/i.test(ua);
  const isIOS = /iP(hone|ad|od)/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isSafari = isIOS && /Safari/i.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  const isSecure = window.isSecureContext !== false && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');

  function testLocalStorage() {
    try {
      const k = '__saya_chk__';
      localStorage.setItem(k, '1');
      const v = localStorage.getItem(k);
      localStorage.removeItem(k);
      return v === '1';
    } catch {
      return false;
    }
  }

  function testIndexedDBOpen() {
    return new Promise((resolve) => {
      if (typeof window.indexedDB === 'undefined') {
        resolve({ ok: false, reason: 'Indisponível neste navegador.' });
        return;
      }
      let settled = false;
      const done = (ok, reason = '') => {
        if (settled) return;
        settled = true;
        resolve({ ok, reason });
      };
      const timer = setTimeout(() => done(false, 'Tempo esgotado ao abrir armazenamento local.'), 2500);
      try {
        const req = indexedDB.open('__saya_probe__', 1);
        req.onupgradeneeded = () => {
          try {
            if (!req.result.objectStoreNames.contains('p')) req.result.createObjectStore('p');
          } catch {}
        };
        req.onerror = () => {
          clearTimeout(timer);
          done(false, req.error?.name === 'InvalidStateError' ? 'Bloqueado (modo anônimo/privado).' : 'Falha ao abrir IndexedDB.');
        };
        req.onblocked = () => {
          clearTimeout(timer);
          done(false, 'Acesso bloqueado por outra aba.');
        };
        req.onsuccess = () => {
          clearTimeout(timer);
          try {
            const db = req.result;
            db.close();
            indexedDB.deleteDatabase('__saya_probe__');
          } catch {}
          done(true);
        };
      } catch {
        clearTimeout(timer);
        done(false, 'Exceção ao acessar IndexedDB.');
      }
    });
  }

  async function testWebCryptoAesGcm() {
    if (!window.crypto || !window.crypto.subtle || typeof window.crypto.getRandomValues !== 'function') {
      return { ok: false, reason: isSecure ? 'Web Crypto API ausente.' : 'Exige conexão segura (HTTPS).' };
    }
    try {
      const raw = new Uint8Array(32);
      crypto.getRandomValues(raw);
      const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
      return { ok: !!key, reason: '' };
    } catch {
      return { ok: false, reason: 'Suporte a AES-256-GCM indisponível.' };
    }
  }

  async function estimateStorage() {
    if (!navigator.storage || typeof navigator.storage.estimate !== 'function') {
      return { quotaMB: null, usageMB: null, freeMB: null };
    }
    try {
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      const quotaMB = quota ? Math.round(quota / (1024 * 1024)) : null;
      const usageMB = Math.round(usage / (1024 * 1024));
      const freeMB = quotaMB != null ? Math.max(0, quotaMB - usageMB) : null;
      return { quotaMB, usageMB, freeMB };
    } catch {
      return { quotaMB: null, usageMB: null, freeMB: null };
    }
  }

  function showWarningBanner(message) {
    const existing = document.getElementById('browser-warning-banner');
    if (existing) return;
    const bar = document.createElement('div');
    bar.id = 'browser-warning-banner';
    bar.style.cssText = [
      'position:fixed', 'top:0', 'left:0', 'right:0', 'z-index:120',
      'background:rgba(24,8,14,0.95)', 'color:#f6eff2', 'padding:10px 14px',
      'font-family:Georgia,"Times New Roman",serif',
      'font-size:0.84rem', 'line-height:1.4', 'text-align:center',
      'border-bottom:1px solid rgba(216,55,80,0.6)', 'box-shadow:0 4px 16px rgba(0,0,0,0.7)',
      'backdrop-filter:blur(6px)'
    ].join(';');
    bar.innerHTML = `${message} <button id="close-warn-bar" style="margin-left:10px;padding:3px 10px;font-family:Georgia,serif;font-size:0.78rem;border-radius:3px;border:1px solid rgba(216,55,80,0.65);background:rgba(184,41,63,0.28);color:#fff;cursor:pointer;">OK</button>`;
    document.body.appendChild(bar);
    const btn = document.getElementById('close-warn-bar');
    if (btn) btn.onclick = () => bar.remove();
  }

  function showBlockingError(missingRequired) {
    document.body.innerHTML = `
      <main style="min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:20px;background:#080609;color:#f3edf0;font-family:Georgia,'Times New Roman',serif;">
        <div style="max-width:480px;width:100%;background:#140f15;border:1px solid rgba(184,41,63,.45);border-top:2px solid #b8293f;border-radius:4px;padding:26px 22px;box-shadow:0 24px 64px rgba(0,0,0,0.85);">
          <h1 style="margin:0 0 10px;font-size:1.4rem;font-weight:400;letter-spacing:0.04em;color:#ff6b81;">Navegador incompatível</h1>
          <p style="margin:0 0 12px;color:#b0a3ab;font-size:0.92rem;line-height:1.5;">
            Este navegador não conseguiu validar os recursos essenciais para baixar, descriptografar e salvar o jogo offline:
          </p>
          <ul style="margin:0 0 16px;padding-left:18px;color:#f3edf0;font-size:0.88rem;line-height:1.65;">
            ${missingRequired.map((c) => `<li><strong>${c.name}</strong>${c.reason ? ` — <span style="color:#d79aa5;">${c.reason}</span>` : ''}</li>`).join('')}
          </ul>
          <p style="margin:0;color:#d79aa5;font-size:0.86rem;line-height:1.45;">
            Abra este site em HTTPS em uma versão atualizada do <strong>Google Chrome</strong>, <strong>Firefox</strong> ou <strong>Safari</strong> (fora da aba anônima).
          </p>
        </div>
      </main>`;
  }


  function detectAutomation() {
    if (isNativeApp) return { blocked: false, score: 0, reasons: [] };
    let score = 0;
    const reasons = [];

    if (navigator.webdriver === true) {
      score += 3;
      reasons.push('webdriver');
    }

    const botUaRe = /(HeadlessChrome|PhantomJS|Selenium|Playwright|Puppeteer|curl\/|python-requests|python-urllib|Go-http-client|Scrapy|Wget|Bytespider|GPTBot|CCBot|ClaudeBot|AhrefsBot|SemrushBot|MJ12bot|DotBot)/i;
    if (botUaRe.test(ua)) {
      score += 3;
      reasons.push('ua');
    }

    const autoProps = [
      '__playwright',
      '__pw_manual',
      '__puppeteer_evaluation_script__',
      'callPhantom',
      '_phantom',
      '_selenium',
      'domAutomation',
      'domAutomationController',
    ];
    if (autoProps.some((k) => k in window) || Object.keys(document).some((k) => /^\$cdc_/.test(k))) {
      score += 3;
      reasons.push('globals');
    }

    if (window.outerWidth === 0 && window.outerHeight === 0) {
      score += 1;
      reasons.push('viewport');
    }

    if (!navigator.languages || navigator.languages.length === 0) {
      score += 1;
      reasons.push('languages');
    }

    return { blocked: score >= 3, score, reasons };
  }

  async function runChecks() {
    const bot = detectAutomation();
    if (bot.blocked) {
      window.__SAYA_BROWSER_INFO__ = { isBot: true, missingRequired: ['Navegador automatizado'], warnings: [] };
      const renderBotBlock = () => {
        document.body.innerHTML = `<main style="min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:20px;background:#080609;color:#f3edf0;font-family:Georgia,serif;"><div style="max-width:420px;width:100%;background:#140f15;border:1px solid rgba(184,41,63,.45);border-top:2px solid #b8293f;border-radius:4px;padding:24px 20px;text-align:center;"><h1 style="margin:0 0 8px;font-size:1.3rem;font-weight:400;color:#ff6b81;">Acesso bloqueado</h1><p style="margin:0;color:#b0a3ab;font-size:0.9rem;line-height:1.45;">Automação ou navegador headless detectado. Abra em um navegador normal.</p></div></main>`;
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderBotBlock, { once: true });
      } else {
        renderBotBlock();
      }
      return window.__SAYA_BROWSER_INFO__;
    }

    const syncChecks = [
      {
        name: 'Contexto seguro (HTTPS)',
        ok: isSecure,
        reason: 'Acesse via https://.',
        required: true,
      },
      {
        name: 'localStorage (saves e configurações)',
        ok: testLocalStorage(),
        reason: 'Armazenamento bloqueado.',
        required: true,
      },
      {
        name: 'Blob / ObjectURL (imagens e áudio)',
        ok: typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function',
        reason: '',
        required: true,
      },
      {
        name: 'Fetch + Streams (download do pacote)',
        ok: typeof window.fetch === 'function' && typeof window.ReadableStream === 'function' && typeof window.AbortController === 'function' && typeof window.TextDecoder === 'function',
        reason: '',
        required: true,
      },
      {
        name: 'Web Audio / HTML5 Audio',
        ok: typeof window.Audio === 'function',
        reason: '',
        required: true,
      },
      {
        name: 'Recursos modernos JS (Promise.allSettled)',
        ok: typeof Promise !== 'undefined' && typeof Promise.allSettled === 'function' && typeof Map === 'function',
        reason: '',
        required: true,
      },
    ];

    const [idbRes, cryptoRes, storage] = await Promise.all([
      testIndexedDBOpen(),
      testWebCryptoAesGcm(),
      estimateStorage(),
    ]);

    const checks = [
      {
        name: 'IndexedDB (armazenamento dos assets)',
        ok: idbRes.ok,
        reason: idbRes.reason,
        required: true,
      },
      {
        name: 'Web Crypto AES-256-GCM',
        ok: cryptoRes.ok,
        reason: cryptoRes.reason,
        required: true,
      },
      ...syncChecks,
    ];

    const probeAudio = typeof Audio === 'function' ? new Audio() : null;
    const supportsOgg = probeAudio ? probeAudio.canPlayType('audio/ogg; codecs="vorbis"') !== '' : false;
    const supportsMp3 = probeAudio ? probeAudio.canPlayType('audio/mpeg') !== '' : false;
    const deviceMemoryGB = typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null;
    const missingRequired = checks.filter((c) => c.required && !c.ok);

    const warnings = [];
    if (isInAppBrowser) {
      warnings.push('Navegador interno detectado. Para evitar travamentos e perda de saves, abra no <strong>Chrome</strong> ou <strong>Safari</strong>.');
    } else if (!supportsOgg && supportsMp3) {
      warnings.push('Este navegador não reproduz <code>.ogg</code> nativamente. Use assets convertidos para MP3 no <code>build.bat</code>.');
    }
    if (storage.freeMB != null && storage.freeMB < 450) {
      warnings.push(`Espaço disponível baixo (~${storage.freeMB} MB). O pacote do jogo precisa de ~450 MB livres para salvar offline.`);
    }

    window.__SAYA_BROWSER_INFO__ = {
      isInAppBrowser,
      isIOS,
      isAndroid,
      isSafari,
      isSecure,
      supportsOgg,
      supportsMp3,
      deviceMemoryGB,
      storageFreeMB: storage.freeMB,
      storageQuotaMB: storage.quotaMB,
      missingRequired: missingRequired.map((c) => c.name),
      warnings,
    };

    const showUI = () => {
      if (missingRequired.length > 0) {
        showBlockingError(missingRequired);
        return;
      }
      if (warnings.length > 0) {
        showWarningBanner(warnings[0]);
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', showUI, { once: true });
    } else {
      showUI();
    }

    return window.__SAYA_BROWSER_INFO__;
  }

  window.__SAYA_BROWSER_CHECK__ = runChecks();
})();

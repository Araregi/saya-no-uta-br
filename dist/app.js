import { AssetLoader, loadRuntimeConfig, loadBootPack } from './assets.js';

const SAVE_KEY = 'saya_web_saves_v1';
const AUTOSAVE_KEY = 'saya_web_autosave_v1';
const QUICKSAVE_KEY = 'saya_web_quicksave_v1';
const SETTINGS_KEY = 'saya_web_settings_v1';
const UNLOCKS_KEY = 'saya_web_unlocks_v1';
const MAX_SLOTS = 30;

// Tempos da sequência de abertura (logos + aviso de ficção). Ajuste aqui se quiser mais lento/rápido.
const BOOT_TIMING = {
  fadeMs: 1200,        // fade-in e fade-out de cada slide
  logoHoldMs: 3200,    // tempo 100% visível (contado DEPOIS do fade-in) de media_a / media_b / winki
  fictionHoldMs: 7000, // aviso "obra de ficção" (cg/fiction.jpg) 100% visível
  gapMs: 500,          // preto entre slides
};

const defaultSettings = {
  gro: 0,           // 0 = normal, 1 = filter grotesque images
  volBgm: 0.60,
  volSfx: 0.50,
  volVoice: 1.00,
  textSpeed: 24,    // ms per char
  autoDelay: 2200,  // ms after line finishes
  fontScale: 100,   // % (75 - 150)
  lineHeight: 1.65, // em (1.10 - 2.20)
};


// Native Capacitor APK detection & Mobile Browser Download-Only Gate
function isNativeAndroidApp() {
  try {
    if (window.__SAYA_OFFLINE_APK__ === true) return true;
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      return true;
    }
    if (/SayaNoUtaApp/i.test(navigator.userAgent || '')) return true;
  } catch {}
  return false;
}

function isMobileDevice() {
  const ua = navigator.userAgent || '';
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) || isIosDevice();
}

function isIosDevice() {
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

let deferredInstallPrompt = null;
const installPromptListeners = new Set();

function isStandalonePwa() {
  try {
    return Boolean(
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
      window.matchMedia?.('(display-mode: minimal-ui)').matches ||
      navigator.standalone === true
    );
  } catch {
    return false;
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  installPromptListeners.forEach((cb) => {
    try { cb(e); } catch {}
  });
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  installPromptListeners.forEach((cb) => {
    try { cb(null); } catch {}
  });
});

async function waitForInstalledPwa() {
  // Inside native Capacitor APK -> play immediately!
  if (isNativeAndroidApp()) return;

  const gate = document.getElementById('pwa-install-gate');
  if (!gate) return;

  const statusText = document.getElementById('apk-status-text');
  const dlBtn = document.getElementById('btn-apk-download');
  const dlMeta = document.getElementById('apk-full-meta');
  const liteBtn = document.getElementById('btn-apk-lite-download');
  const liteMeta = document.getElementById('apk-lite-meta');
  const iosBox = document.getElementById('pwa-gate-ios');
  const pcDesc = document.getElementById('pwa-gate-pc-desc');
  const pcSteps = document.getElementById('pwa-gate-pc-steps');
  const installBtn = document.getElementById('btn-pwa-install');

  // Desktop PC: allow ONLY when opened inside the installed PWA (nothing downloaded in regular browser tabs)
  if (!isMobileDevice()) {
    if (isStandalonePwa()) return;

    if (statusText) statusText.classList.add('hidden');
    if (iosBox) iosBox.classList.add('hidden');
    if (dlBtn) dlBtn.classList.add('hidden');
    if (liteBtn) liteBtn.classList.add('hidden');
    if (pcDesc) pcDesc.classList.remove('hidden');

    const syncPcPromptUi = () => {
      if (isStandalonePwa()) {
        gate.classList.add('hidden');
        return true;
      }
      if (deferredInstallPrompt) {
        if (installBtn) installBtn.classList.remove('hidden');
        if (pcSteps) pcSteps.classList.add('hidden');
      } else {
        if (installBtn) installBtn.classList.add('hidden');
        if (pcSteps) pcSteps.classList.remove('hidden');
      }
      return false;
    };

    syncPcPromptUi();
    gate.classList.remove('hidden');

    if (installBtn) {
      installBtn.onclick = async () => {
        if (!deferredInstallPrompt) return;
        const evt = deferredInstallPrompt;
        deferredInstallPrompt = null;
        try {
          await evt.prompt();
          const choice = await evt.userChoice;
          if (choice && choice.outcome === 'accepted') {
            if (pcDesc) pcDesc.textContent = 'Aplicativo instalado! Abra o Saya no Uta pelo atalho criado.';
            if (installBtn) installBtn.classList.add('hidden');
            if (pcSteps) pcSteps.classList.add('hidden');
            return;
          }
        } catch {}
        syncPcPromptUi();
      };
    }

    return new Promise((resolve) => {
      let done = false;
      const finishIfStandalone = () => {
        if (done) return;
        if (isStandalonePwa()) {
          done = true;
          installPromptListeners.delete(onPrompt);
          gate.classList.add('hidden');
          resolve();
        }
      };
      const onPrompt = () => {
        if (!finishIfStandalone()) syncPcPromptUi();
      };
      installPromptListeners.add(onPrompt);
      try {
        window.matchMedia('(display-mode: standalone)').addEventListener?.('change', finishIfStandalone);
        window.matchMedia('(display-mode: window-controls-overlay)').addEventListener?.('change', finishIfStandalone);
        window.matchMedia('(display-mode: minimal-ui)').addEventListener?.('change', finishIfStandalone);
      } catch {}
    });
  }

  if (isIosDevice()) {
    if (iosBox) iosBox.classList.remove('hidden');
    if (statusText) statusText.classList.add('hidden');
    if (dlBtn) dlBtn.classList.add('hidden');
    if (liteBtn) liteBtn.classList.add('hidden');
    gate.classList.remove('hidden');
    return new Promise(() => {});
  }

  gate.classList.remove('hidden');

  const fmtMb = (bytes) => (bytes > 0 ? `${(bytes / 1048576).toFixed(1)} MB` : '');

  try {
    const res = await fetch('/api/apk?info=1', { cache: 'no-store' });
    const data = await res.json();
    const full = data && data.full ? data.full : (data && data.available ? data : null);
    const lite = data && data.lite ? data.lite : null;
    let anyAvailable = false;

    if (full && full.available) {
      anyAvailable = true;
      const mb = fmtMb(full.size);
      if (dlBtn) {
        dlBtn.href = full.url || '/api/apk?variant=full';
        dlBtn.classList.remove('hidden', 'disabled');
      }
      if (dlMeta) {
        dlMeta.textContent = mb ? `Offline • qualidade original • ${mb}` : 'Offline • qualidade original';
      }
    } else if (dlBtn) {
      dlBtn.classList.add('hidden');
    }

    if (lite && lite.available) {
      anyAvailable = true;
      const mb = fmtMb(lite.size);
      if (liteBtn) {
        liteBtn.href = lite.url || '/api/apk?variant=lite';
        liteBtn.classList.remove('hidden', 'disabled');
      }
      if (liteMeta) {
        liteMeta.textContent = mb ? `Offline • menor tamanho • ${mb}` : 'Offline • menor tamanho';
      }
    } else if (liteBtn) {
      liteBtn.classList.add('hidden');
    }

    if (anyAvailable) {
      if (statusText) statusText.classList.add('hidden');
    } else {
      if (statusText) statusText.textContent = 'APK indisponível no momento.';
      if (dlBtn) dlBtn.classList.add('hidden');
      if (liteBtn) liteBtn.classList.add('hidden');
    }
  } catch {
    if (statusText) statusText.classList.add('hidden');
  }

  // Mobile browser NEVER enters the game — stays strictly on the APK download screen
  return new Promise(() => {});
}

const state = {
  story: null,
  assets: new AssetLoader(),
  cfg: { zipUrl: '' },
  settings: { ...defaultSettings, ...loadJSON(SETTINGS_KEY, {}) },
  unlocks: loadJSON(UNLOCKS_KEY, { end1_clear: 0, end2_clear: 0, end3_clear: 0, cgset_0: 0, cgset_1: 0, cgset_2: 0, cgset_3: 0, cgset_4: 0 }),
  vars: {},
  ip: 0,
  running: false,
  waitingClick: false,
  waitingChoice: false,
  autoPlay: false,
  skipping: false,
  autoTimer: null,
  skipTimer: null,
  currentBg: 'black',
  sprites: {},
  lspSprites: {},
  overlayTexts: [],
  pageHtml: '',
  currentText: '',
  boxMode: 'box9',
  textVisible: true,
  backlog: [],
  bgmAudio: new Audio(),
  voiceAudio: new Audio(),
  sfxAudios: new Map(),
  currentBgmSrc: '',
};

state.bgmAudio.loop = true;
state.bgmAudio.addEventListener('ended', () => {
  if (state.bgmLoopStartSec > 0 && state.currentBgmSrc && state.settings.volBgm > 0) {
    try {
      state.bgmAudio.currentTime = state.bgmLoopStartSec;
      state.bgmAudio.play().catch(() => {});
    } catch {}
  }
});
state.bgmAudio.addEventListener('timeupdate', () => {
  if (
    state.bgmLoopEndSec > state.bgmLoopStartSec &&
    state.bgmAudio.currentTime >= state.bgmLoopEndSec &&
    state.currentBgmSrc &&
    state.settings.volBgm > 0
  ) {
    try {
      state.bgmAudio.currentTime = state.bgmLoopStartSec;
    } catch {}
  }
});

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) {
    if (e && (e.name === 'QuotaExceededError' || e.code === 22)) {
      console.warn('localStorage cheio ao salvar', key);
    }
  }
}

function sanitizePageHtml(raw) {
  const s = String(raw || '');
  // Decode only known safe tags into placeholders, escape everything else idempotently
  const tokens = [];
  const hold = (tag) => {
    const idx = tokens.push(tag) - 1;
    return `\u0000SAFE_${idx}\u0000`;
  };
  let work = s
    .replace(/<span\s+class="para-break"\s*><\/span>/gi, () => hold('<span class="para-break"></span>'))
    .replace(/<br\s*\/?>/gi, () => hold('<br>'))
    .replace(/<(\/?(?:em|p))>/gi, (_, tag) => hold(`<${tag.toLowerCase()}>`));
  // Escape raw HTML without double-escaping existing valid entities (&amp;, &lt;, &gt;, &quot;, &#39;)
  work = work
    .replace(/&(?!(?:amp|lt|gt|quot|#39|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return work.replace(/\u0000SAFE_(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || '');
}

const $ = (id) => document.getElementById(id);

function applyFontScale() {
  const scale = Math.max(75, Math.min(150, Number(state.settings.fontScale) || 100)) / 100;
  const lh = Math.max(1.10, Math.min(2.20, Number(state.settings.lineHeight) || 1.65));
  document.documentElement.style.setProperty('--text-scale', String(scale));
  document.documentElement.style.setProperty('--line-height', lh.toFixed(2));
  syncTextboxScrollCue($('textbox'));
}

function isRealFullscreenActive() {
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
}

function isFullscreenActive() {
  return Boolean(
    isNativeAndroidApp() ||
    isRealFullscreenActive() ||
    isStandalonePwa() ||
    window.matchMedia?.('(display-mode: fullscreen)').matches
  );
}

function isLandscapeActive() {
  return window.innerWidth >= window.innerHeight;
}

function isGateBlocking() {
  const pwaGate = document.getElementById('pwa-install-gate');
  if (pwaGate && !pwaGate.classList.contains('hidden')) return false;
  const landscape = isLandscapeActive();
  const inGame = !$('game-screen').classList.contains('hidden');
  return !landscape || (inGame && !isFullscreenActive());
}

function updateOrientationGate() {
  const gate = $('orientation-gate');
  if (!gate) return;
  const pwaGate = document.getElementById('pwa-install-gate');
  if (pwaGate && !pwaGate.classList.contains('hidden')) {
    gate.classList.add('hidden');
    return;
  }
  const inGame = !$('game-screen').classList.contains('hidden');
  const landscape = isLandscapeActive();
  const fs = isFullscreenActive();
  const msg = $('orientation-gate-msg');
  if (!landscape && inGame && !fs) {
    msg.textContent = 'Gire o aparelho para a horizontal e ative a tela cheia para jogar.';
  } else if (!landscape) {
    msg.textContent = 'Gire o aparelho para o modo paisagem (horizontal) para continuar.';
  } else if (inGame && !fs) {
    msg.textContent = 'Ative o modo tela cheia para jogar.';
  }
  const blocked = !landscape || (inGame && !fs);
  gate.classList.toggle('hidden', !blocked);
  if (blocked && (state.autoPlay || state.skipping)) {
    state.autoPlay = false;
    state.skipping = false;
    $('btn-auto')?.classList.remove('active');
    $('btn-skip')?.classList.remove('active');
  }
}

async function enterFullscreenLandscape() {
  if (isNativeAndroidApp()) {
    updateOrientationGate();
    return;
  }
  const docEl = document.documentElement;
  try {
    if (!isRealFullscreenActive()) {
      if (docEl.requestFullscreen) {
        try {
          await docEl.requestFullscreen({ navigationUI: 'hide' });
        } catch {
          await docEl.requestFullscreen();
        }
      } else if (docEl.webkitRequestFullscreen) {
        await docEl.webkitRequestFullscreen();
      }
    }
  } catch {}
  try {
    if (isMobileDevice() && screen.orientation?.lock) {
      await screen.orientation.lock('landscape');
    }
  } catch {}
  updateOrientationGate();
}

function showScreen(name) {
  const warn = $('warning-screen');
  if (warn) warn.classList.toggle('hidden', name !== 'warning');
  const logo = $('logo-screen');
  if (logo) logo.classList.toggle('hidden', name !== 'logo');
  const splash = $('cdn-splash');
  if (splash) splash.classList.toggle('hidden', name !== 'cdn-splash');
  $('setup-screen').classList.toggle('hidden', name !== 'setup');
  $('title-screen').classList.toggle('hidden', name !== 'title');
  $('game-screen').classList.toggle('hidden', name !== 'game');
  updateOrientationGate();
}

function setCdnProgress(pct = 0, label = '') {
  const clamped = Math.max(0, Math.min(100, pct));
  const fill = $('cdn-progress-fill');
  const txt = $('cdn-progress-text');
  const pctEl = $('cdn-progress-pct');
  if (fill) fill.style.width = `${clamped}%`;
  if (txt) txt.textContent = label;
  if (pctEl) pctEl.textContent = `${Math.round(clamped)}%`;
}

function setProgress(show, pct = 0, label = '') {
  $('setup-progress').classList.toggle('hidden', !show);
  $('progress-fill').style.width = `${Math.max(0, Math.min(100, pct))}%`;
  $('progress-text').textContent = label;
  $('progress-pct').textContent = `${Math.round(pct)}%`;
}

function setStatus(msg) {
  $('setup-status').textContent = msg;
}

function syncVarsFromSettings() {
  applyFontScale();
  state.vars.gro = state.settings.gro ? 1 : 0;
  state.vars.volmp3 = state.settings.volBgm > 0 ? 0 : -1;
  state.vars.volsfx = state.settings.volSfx > 0 ? 0 : -1;
  for (let i = 0; i <= 12; i++) {
    state.vars[`vol${i}`] = state.settings.volVoice > 0 ? 0 : -1;
  }
  state.bgmAudio.volume = state.settings.volBgm;
  if (state.settings.volBgm > 0 && state.currentBgmSrc && state.bgmAudio.paused && state.bgmAudio.src) {
    state.bgmAudio.play().catch(() => {});
  }
  state.voiceAudio.volume = state.settings.volVoice;
  for (const [ch, a] of state.sfxAudios.entries()) {
    a.volume = sfxVolKinds.get(ch) === 'voice' ? state.settings.volVoice : state.settings.volSfx;
  }
}

function evalCond(cond) {
  const lhs = Number(state.vars[cond.var] ?? 0);
  const rhs = Number(cond.val);
  switch (cond.op) {
    case '=': return lhs === rhs;
    case '!=': return lhs !== rhs;
    case '<': return lhs < rhs;
    case '>': return lhs > rhs;
    case '<=': return lhs <= rhs;
    case '>=': return lhs >= rhs;
    default: return false;
  }
}

let bgRenderToken = 0;
let spriteRenderToken = 0;
let lspRenderToken = 0;
let originalAssetsPromise = null;
let cursorMeta = {
  cur00: null, // { url, frames: 7, durMs: 1120, aspect }
  cur01: null, // { url, frames: 5, durMs: 800, aspect }
};
let activeTypeSkip = null;
let typeRunToken = 0;

function loadOriginalFontsAndCursors() {
  if (originalAssetsPromise) return originalAssetsPromise;
  originalAssetsPromise = (async () => {
  // Load exact fonts from 00.utf:132-133
  const fontSpecs = [
    { path: 'fonts/sazanamigothic-cyrillic.ttf', weight: '400', style: 'normal' },
    { path: 'fonts/dejavusanscondensed.ttf', weight: '400', style: 'normal', fallback: true },
    { path: 'fonts/dejavusanscondensed-oblique.ttf', weight: '400', style: 'italic' },
  ];
  let normalLoaded = false;
  for (const spec of fontSpecs) {
    if (spec.fallback && normalLoaded) continue;
    try {
      const url = await state.assets.getUrl(spec.path);
      if (!url) continue;
      if (typeof FontFace === 'function') {
        const ff = new FontFace('SayaOriginal', `url("${url}")`, { weight: spec.weight, style: spec.style });
        const loaded = await ff.load();
        document.fonts.add(loaded);
        if (spec.style === 'normal') normalLoaded = true;
      }
    } catch {}
  }
  // Load exact original window frame (data/f05.png from 00.utf *box9/*box5/*warning/*saya_config/*saya_load/*saya_save/*saya_staff)
  try {
    const f05Url = await state.assets.getUrl('data/f05.png');
    if (f05Url) {
      window.__SAYA_F05_URL__ = f05Url;
      const box = $('textbox');
      if (box) {
        box.style.backgroundImage = `url("${f05Url}")`;
        box.classList.add('has-original-frame');
      }
      const warnBox = document.querySelector('#warning-screen .warning-box');
      if (warnBox) {
        warnBox.style.backgroundImage = `url("${f05Url}")`;
        warnBox.classList.add('has-original-frame');
      }
    }
  } catch {}
  // Load exact animated leaf cursors from 00.utf:215-216
  for (const [key, path, frames, frameMs] of [
    ['cur00', 'data/cur00.png', 7, 160],
    ['cur01', 'data/cur01.png', 5, 160],
  ]) {
    try {
      const url = await state.assets.getUrl(path);
      if (!url) continue;
      const probe = new Image();
      probe.src = url;
      await new Promise((r) => { probe.onload = r; probe.onerror = r; });
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        const frameW = probe.naturalWidth / frames;
        cursorMeta[key] = {
          url,
          frames,
          durMs: frames * frameMs,
          aspect: frameW / probe.naturalHeight,
        };
      }
    } catch {}
  }
  })();
  return originalAssetsPromise;
}

const uiSfxPool = new Map();
async function playUiSfx(stem = 'se_ch_click') {
  try {
    let a = uiSfxPool.get(stem);
    if (!a) {
      const url = (await state.assets.getUrl(`sound/${stem}.ogg`)) || (await state.assets.getUrl(`sound/${stem}.mp3`));
      if (!url) return;
      a = new Audio(url);
      uiSfxPool.set(stem, a);
    }
    a.currentTime = 0;
    a.volume = Math.max(0, Math.min(1, state.settings.volSfx ?? 0.5));
    a.play().catch(() => {});
  } catch {}
}

function buildCursorHtml() {
  const key = state.pendingClear ? 'cur01' : 'cur00';
  const meta = cursorMeta[key] || cursorMeta.cur00 || cursorMeta.cur01;
  if (!meta) return '';
  return `<span class="leaf-cursor" style="width:${(meta.aspect * 1.15).toFixed(3)}em;height:1.15em;"><img class="leaf-cursor-sprite" src="${meta.url}" alt="" style="--cur-frames:${meta.frames};--cur-dur:${meta.durMs}ms;"></span>`;
}

async function applyBg(src, dur = 350) {
  const token = ++bgRenderToken;
  state.currentBg = src;
  const el = $('bg-layer');
  const fadeMs = state.skipping ? 0 : ((dur === undefined || dur === null || Number.isNaN(Number(dur))) ? 350 : Math.max(0, Math.min(Number(dur), 2500)));

  const crossfadeTo = (node) => {
    const oldFrames = Array.from(el.querySelectorAll('.bg-frame'));
    el.appendChild(node);
    if (fadeMs > 0) {
      node.style.transitionDuration = `${fadeMs}ms`;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (token === bgRenderToken) node.classList.add('active');
        });
      });
      setTimeout(() => {
        if (token !== bgRenderToken) return;
        for (const old of oldFrames) old.remove();
      }, fadeMs + 60);
    } else {
      node.classList.add('active');
      for (const old of oldFrames) old.remove();
    }
  };

  const solidColor = src === 'white' ? '#ffffff'
    : src === 'black' ? '#000000'
    : (/^#[0-9a-f]{6}$/i.test(src) ? src : null);
  if (solidColor) {
    const solid = document.createElement('div');
    solid.className = 'bg-frame';
    solid.style.backgroundColor = solidColor;
    crossfadeTo(solid);
    if (!state.skipping && fadeMs > 0) await sleep(fadeMs);
    return;
  }

  const url = await state.assets.getUrl(src);
  if (token !== bgRenderToken) return;
  if (url) {
    const img = document.createElement('img');
    img.className = 'bg-frame';
    img.alt = '';
    img.src = url;
    try {
      if (typeof img.decode === 'function') await img.decode();
    } catch {}
    if (token !== bgRenderToken) return;
    el.style.backgroundColor = '#000';
    crossfadeTo(img);
    if (!state.skipping && fadeMs > 0) await sleep(fadeMs);
  }
}

async function renderSprites(fadeMsOverride = null, waitForFade = true) {
  const token = ++spriteRenderToken;
  const layer = $('sprite-layer');
  if (!layer) return;
  const entries = Object.entries(state.sprites);
  const resolved = [];
  for (const [pos, src] of entries) {
    const url = await state.assets.getUrl(src);
    if (token !== spriteRenderToken) return;
    if (url) resolved.push([pos, url]);
  }
  if (token !== spriteRenderToken) return;

  const fadeMs = state.skipping
    ? 0
    : (typeof fadeMsOverride === 'number' && !Number.isNaN(fadeMsOverride)
        ? Math.max(0, Math.min(fadeMsOverride, 1000))
        : 500);

  // Decode incoming sprites first so exact 800x600 proportional size is applied before display
  const prepared = await Promise.all(resolved.map(async ([pos, url]) => {
    const img = document.createElement('img');
    img.src = url;
    img.dataset.pos = pos;
    img.decoding = 'async';
    img.className = `sprite ${pos}`;
    try {
      if (typeof img.decode === 'function') await img.decode();
    } catch {}
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      // Scale strictly by height inside the 600px virtual stage with width:auto so sprites
      // match exact 800x600 proportions on PC/landscape AND never distort if viewport resizes
      img.style.height = `${(img.naturalHeight / 600) * 100}%`;
      img.style.width = 'auto';
      // Full-canvas 800x600 sprites are already pre-positioned inside the frame
      if (img.naturalWidth >= 800) {
        img.style.left = '50%';
      }
    }
    return [pos, url, img];
  }));
  if (token !== spriteRenderToken) return;

  if (fadeMs === 0) {
    layer.innerHTML = '';
    for (const [, , img] of prepared) layer.appendChild(img);
    return;
  }

  const nextByPos = new Map(prepared.map(([pos, url]) => [pos, url]));
  const existing = Array.from(layer.querySelectorAll('img.sprite'));
  const keepPos = new Set();
  const replacingOld = new Map(); // pos -> array of old <img> kept opaque underneath while new fades in

  for (const el of existing) {
    const pos = el.dataset.pos || '';
    const nextUrl = nextByPos.get(pos);
    if (nextUrl && el.src === nextUrl && !el.dataset.exiting) {
      keepPos.add(pos);
    } else if (nextUrl && !el.dataset.exiting) {
      // Same slot swapping expression: keep old sprite at opacity 1 underneath (no ghosting!)
      el.dataset.exiting = '1';
      if (!replacingOld.has(pos)) replacingOld.set(pos, []);
      replacingOld.get(pos).push(el);
    } else if (!el.dataset.exiting) {
      // Slot is being cleared (cl / bg): fade out smoothly
      el.dataset.exiting = '1';
      el.style.transitionDuration = `${fadeMs}ms`;
      el.style.opacity = '0';
      setTimeout(() => {
        if (el.parentNode) el.remove();
      }, fadeMs + 60);
    }
  }

  for (const [pos, , img] of prepared) {
    if (keepPos.has(pos)) continue;
    const oldList = replacingOld.get(pos);
    img.style.transitionDuration = `${fadeMs}ms`;
    img.style.opacity = '0';
    layer.appendChild(img);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!img.dataset.exiting && img.parentNode) {
          img.style.opacity = '1';
        }
      });
    });
    if (oldList && oldList.length) {
      setTimeout(() => {
        for (const oldEl of oldList) {
          if (oldEl.parentNode) oldEl.remove();
        }
      }, fadeMs + 60);
    }
  }
  if (waitForFade && fadeMs > 0 && !state.skipping) {
    await sleep(fadeMs);
  }
}

async function renderLspSprites() {
  const token = ++lspRenderToken;
  const layer = $('lsp-layer');
  if (!layer) return;
  const entries = Object.entries(state.lspSprites);
  const resolved = [];
  for (const [id, item] of entries) {
    const url = await state.assets.getUrl(item.src);
    if (token !== lspRenderToken) return;
    if (url) resolved.push([id, item, url]);
  }
  if (token !== lspRenderToken) return;

  // Ponscripter draws lsp images at their natural size at (x,y) in the 800x600 space.
  // Decode first so width/height can be set before the layer is swapped (no flicker).
  const imgs = await Promise.all(resolved.map(async ([id, item, url]) => {
    const img = document.createElement('img');
    img.src = url;
    img.decoding = 'async';
    img.className = 'lsp-sprite';
    img.dataset.lspId = String(id);
    try {
      if (typeof img.decode === 'function') await img.decode();
    } catch {}
    const alpha = typeof item.alpha === 'number' ? item.alpha : 255;
    img.style.opacity = String(Math.max(0, Math.min(1, alpha / 255)));
    img.style.left = `${((Number(item.x) || 0) / 800) * 100}%`;
    img.style.top = `${((Number(item.y) || 0) / 600) * 100}%`;
    if (!item.src.startsWith('system/') && img.naturalWidth > 0 && img.naturalHeight > 0) {
      img.style.width = `${(img.naturalWidth / 800) * 100}%`;
      img.style.height = `${(img.naturalHeight / 600) * 100}%`;
    }
    return img;
  }));
  if (token !== lspRenderToken) return;
  layer.innerHTML = '';
  for (const img of imgs) layer.appendChild(img);
}

function renderOverlayTexts() {
  const layer = $('overlay-layer');
  layer.innerHTML = '';
  for (const item of state.overlayTexts) {
    const div = document.createElement('div');
    div.className = 'overlay-text';
    div.dataset.overlayId = String(item.id);
    div.style.color = (typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color)) ? item.color : '#ffffff';
    if (typeof item.x === 'number' && typeof item.y === 'number') {
      div.classList.add('positioned');
      div.style.left = `${(item.x / 800) * 100}%`;
      div.style.top = `${(item.y / 600) * 100}%`;
    }
    div.innerHTML = formatSayaText(item.text);
    layer.appendChild(div);
  }
}

async function playFlash(color = '#fff', times = 1) {
  const el = $('flash-layer');
  el.style.background = color;
  for (let i = 0; i < times; i++) {
    el.style.opacity = '0.9';
    await sleep(65);
    el.style.opacity = '0';
    await sleep(65);
  }
}

let bgmToken = 0;
let voiceToken = 0;
const sfxTokens = new Map();
const sfxVolKinds = new Map();

async function playBgm(src, loop = true) {
  if (state.currentBgmSrc === src && !state.bgmAudio.paused) return;
  const token = ++bgmToken;
  const url = await state.assets.getUrl(src);
  if (token !== bgmToken || !url) return;
  state.currentBgmSrc = src;
  state.bgmAudio.src = url;
  state.bgmLoopStartSec = 0;
  state.bgmLoopEndSec = 0;
  if (loop && state.story?.loops && src) {
    const stem = src.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
    const lm = state.story.loops[stem];
    if (lm && typeof lm.start === 'number' && typeof lm.sample_rate === 'number' && lm.sample_rate > 0) {
      state.bgmLoopStartSec = lm.start / lm.sample_rate;
      if (typeof lm.end === 'number' && lm.end > lm.start) {
        state.bgmLoopEndSec = lm.end / lm.sample_rate;
      }
    }
  }
  state.bgmAudio.loop = loop && state.bgmLoopStartSec === 0;
  state.bgmAudio.volume = state.settings.volBgm;
  if (state.settings.volBgm > 0) {
    state.bgmAudio.play().catch(() => {});
  }
}

function stopBgm() {
  bgmToken++;
  state.currentBgmSrc = '';
  state.bgmLoopStartSec = 0;
  state.bgmLoopEndSec = 0;
  state.bgmAudio.pause();
  state.bgmAudio.currentTime = 0;
}

async function playVoice(src) {
  const token = ++voiceToken;
  if (state.settings.volVoice <= 0) return;
  const url = await state.assets.getUrl(src);
  if (token !== voiceToken || !url) return;
  state.voiceAudio.pause();
  state.voiceAudio.src = url;
  state.voiceAudio.volume = state.settings.volVoice;
  state.voiceAudio.play().catch(() => {});
}

async function playSfx(channel, src, loop = false, volKind = 'sfx') {
  const token = (sfxTokens.get(channel) || 0) + 1;
  sfxTokens.set(channel, token);
  sfxVolKinds.set(channel, volKind);
  const vol = volKind === 'voice' ? state.settings.volVoice : state.settings.volSfx;
  if (vol <= 0) {
    const prev = state.sfxAudios.get(channel);
    if (prev) { prev.pause(); prev.currentTime = 0; }
    return;
  }
  const url = await state.assets.getUrl(src);
  if (sfxTokens.get(channel) !== token || !url) return;
  let audio = state.sfxAudios.get(channel);
  if (!audio) {
    audio = new Audio();
    state.sfxAudios.set(channel, audio);
  }
  audio.pause();
  audio.src = url;
  audio.loop = loop;
  audio.volume = volKind === 'voice' ? state.settings.volVoice : state.settings.volSfx;
  audio.play().catch(() => {});
}

function stopAudioChannel(channel) {
  if (channel === 0) {
    voiceToken++;
    state.voiceAudio.pause();
    state.voiceAudio.currentTime = 0;
  } else {
    sfxTokens.set(channel, (sfxTokens.get(channel) || 0) + 1);
    if (state.sfxAudios.has(channel)) {
      const a = state.sfxAudios.get(channel);
      a.pause();
      a.currentTime = 0;
    }
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function stripSayaTags(s) {
  return String(s || '').replace(/~i~/g, '');
}

function formatSayaText(s) {
  const src = String(s || '');
  let out = '';
  let inItalic = false;
  let i = 0;
  while (i < src.length) {
    if (src.startsWith('~i~', i)) {
      out += inItalic ? '</em>' : '<em>';
      inItalic = !inItalic;
      i += 3;
      continue;
    }
    const ch = src[i++];
    if (ch === '&') out += '&amp;';
    else if (ch === '<') out += '&lt;';
    else if (ch === '>') out += '&gt;';
    else if (ch === '"') out += '&quot;';
    else if (ch === "'") out += '&#39;';
    else out += ch;
  }
  if (inItalic) out += '</em>';
  return out;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/~i~([\s\S]*?)~i~/g, '<em>$1</em>')
    .replace(/~i~/g, '');
}

let tbUserScrolledUp = false;
let tbLastPageLen = 0;

function syncTextboxScrollCue(box) {
  if (!box) return;
  box.classList.toggle('has-scroll-above', box.scrollTop > 6);
}

function updateTextboxUI() {
  const box = $('textbox');
  box.classList.toggle('hidden', !state.textVisible);
  box.classList.toggle('box5', state.boxMode === 'box5');
  box.classList.toggle('box9', state.boxMode !== 'box5');
  const prevLen = tbLastPageLen;
  const newLen = (state.pageHtml || '').length;
  const wasNearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) <= 44;
  const cursorHtml = state.waitingClick ? buildCursorHtml() : '';
  $('text-content').innerHTML = state.pageHtml + cursorHtml;
  const fallbackArrow = $('next-indicator');
  fallbackArrow.classList.toggle('hidden', !state.waitingClick || Boolean(cursorHtml));
  if (newLen === 0 || newLen < prevLen) {
    tbUserScrolledUp = false;
    box.scrollTop = 0;
  } else if (!tbUserScrolledUp || wasNearBottom) {
    box.scrollTop = box.scrollHeight;
    tbUserScrolledUp = false;
  }
  tbLastPageLen = newLen;
  syncTextboxScrollCue(box);
}

function clearAutoSkipTimers() {
  if (state.autoTimer) clearTimeout(state.autoTimer);
  if (state.skipTimer) clearTimeout(state.skipTimer);
  state.autoTimer = null;
  state.skipTimer = null;
  if (typeof autoVoiceCleanup === 'function') {
    autoVoiceCleanup();
    autoVoiceCleanup = null;
  }
}

function preloadAhead(fromIp) {
  try {
    const cmds = state.story?.commands;
    if (!Array.isArray(cmds)) return;
    let preBg = false;
    let preVoice = false;
    const inspect = (cmd) => {
      if (!cmd) return;
      if (cmd.type === 'bg' && !preBg && cmd.src && cmd.src !== 'black' && cmd.src !== 'white' && !cmd.src.startsWith('#')) {
        preBg = true;
        state.assets.getUrl(cmd.src).catch(() => {});
      } else if (cmd.type === 'voice' && !preVoice && cmd.src) {
        preVoice = true;
        state.assets.getUrl(cmd.src).catch(() => {});
      } else if (cmd.type === 'if' && Array.isArray(cmd.then)) {
        for (const sub of cmd.then) inspect(sub);
      }
    };
    const end = Math.min(cmds.length, fromIp + 8);
    for (let i = fromIp; i < end && !(preBg && preVoice); i++) {
      inspect(cmds[i]);
    }
  } catch {}
}

let autoVoiceCleanup = null;

function clearAutoVoiceWait() {
  if (typeof autoVoiceCleanup === 'function') {
    autoVoiceCleanup();
    autoVoiceCleanup = null;
  }
}

function scheduleNextIfNeeded() {
  clearAutoSkipTimers();
  clearAutoVoiceWait();
  if (!state.waitingClick || state.waitingChoice) return;
  if (state.skipping) {
    state.skipTimer = setTimeout(() => advance(), 100);
  } else if (state.autoPlay) {
    const v = state.voiceAudio;
    if (state.settings.volVoice > 0 && v && !v.paused && !v.ended) {
      const done = () => {
        clearAutoVoiceWait();
        if (!state.autoPlay || !state.waitingClick || state.waitingChoice) return;
        state.autoTimer = setTimeout(() => advance(), Math.min(state.settings.autoDelay, 1200));
      };
      const onEnd = () => done();
      const onErr = () => done();
      const guard = setTimeout(() => done(), 25000);
      v.addEventListener('ended', onEnd, { once: true });
      v.addEventListener('error', onErr, { once: true });
      autoVoiceCleanup = () => {
        clearTimeout(guard);
        v.removeEventListener('ended', onEnd);
        v.removeEventListener('error', onErr);
      };
    } else {
      state.autoTimer = setTimeout(() => advance(), state.settings.autoDelay);
    }
  }
}

async function playStaffRoll() {
  state.textVisible = false;
  state.pageHtml = '';
  state.sprites = {};
  state.overlayTexts = [];
  updateTextboxUI();
  await renderSprites();
  renderOverlayTexts();
  await applyBg('black', 400);

  if (state.skipping) return;

  const [staffUrl, ponUrl] = await Promise.all([
    state.assets.getUrl('cg/staff.png').catch(() => null),
    state.assets.getUrl('cg/staff_pon.png').catch(() => null),
  ]);

  if (!staffUrl && !ponUrl) {
    state.pageHtml += '<p><em>— Créditos: Nitro+ / Zero Force Translations / Web Port —</em></p>';
    updateTextboxUI();
    await sleep(1500);
    return;
  }

  let aborted = false;
  const overlay = document.createElement('div');
  overlay.className = 'staff-roll-overlay';
  const onSkip = () => { aborted = true; };
  overlay.addEventListener('click', onSkip);
  document.body.appendChild(overlay);

  try {
    if (staffUrl && !aborted) {
      const img = document.createElement('img');
      img.className = 'staff-roll-img';
      img.src = staffUrl;
      img.alt = 'Créditos';
      await new Promise((r) => { img.onload = r; img.onerror = r; });
      overlay.appendChild(img);

      // Original 00.utf:323-327 scrolls y=600 upward by 3px every 10ms (~31.4s total)
      const rect = img.getBoundingClientRect();
      const vpH = window.innerHeight || 600;
      const startY = vpH;
      const endY = -Math.max(rect.height, vpH);
      const totalDist = startY - endY;
      const durMs = 31500;
      const startTs = performance.now();
      await new Promise((resolve) => {
        const tick = (now) => {
          if (aborted) return resolve();
          const t = Math.min(1, (now - startTs) / durMs);
          img.style.top = `${startY - totalDist * t}px`;
          if (t < 1) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      if (!aborted) await sleep(2000);
      img.style.transition = 'opacity 2000ms ease';
      img.style.opacity = '0';
      if (!aborted) await sleep(2000);
      img.remove();
    }

    if (ponUrl && !aborted) {
      await sleep(1000);
      const pon = document.createElement('img');
      pon.className = 'staff-pon-img';
      pon.src = ponUrl;
      pon.alt = '';
      overlay.appendChild(pon);
      requestAnimationFrame(() => pon.classList.add('visible'));
      const waitEnd = performance.now() + 10000;
      while (!aborted && performance.now() < waitEnd) await sleep(150);
      pon.classList.remove('visible');
      if (!aborted) await sleep(2000);
    }
  } finally {
    overlay.removeEventListener('click', onSkip);
    overlay.remove();
  }
}

function openCreditsModal() {
  openModal('Créditos — Comentário do Out', (body) => {
    body.innerHTML = `<div class="credits-text">
      <p><strong>Parabéns! Você completou Saya no Uta.</strong></p>
      <p>Olá, tudo bem com você? Pelo visto, você aguentou mesmo toda a jornada dos personagens de Saya no Uta. Como se sente? Gostou da história?</p>
      <p>Como o projeto foi dirigido e escrito por Gen Urobuchi, é de se esperar que saiu algo marcante. Fundi elementos da tradução oficial da JAST USA com a primeira tradução feita por fãs, adaptando tudo ao português.</p>
      <p>Meu objetivo com esta tradução sempre foi espalhar o gênero de <em>visual novels</em> pelo país, para que mais pessoas desfrutem de uma narrativa atrelada à causa e efeito entre as escolhas e suas consequências.</p>
      <p><em>- Out (Zero Force Translations)</em></p>
    </div>`;
  });
}

async function execCommand(cmd) {
  switch (cmd.type) {
    case 'if':
      if (evalCond(cmd.cond)) {
        for (const sub of cmd.then) {
          const pause = await execCommand(sub);
          if (pause) return true;
        }
      }
      return false;

    case 'bg': {
      const hadSprites = Object.keys(state.sprites).length > 0;
      if (hadSprites) {
        state.sprites = {};
        const sprFade = state.skipping ? 0 : (typeof cmd.dur === 'number' ? cmd.dur : 200);
        renderSprites(sprFade, false);
      }
      await applyBg(cmd.src, cmd.dur);
      return false;
    }

    case 'ld':
      state.sprites[cmd.pos] = cmd.src;
      await renderSprites(typeof cmd.dur === 'number' ? cmd.dur : null);
      return false;

    case 'cl':
      if (cmd.pos === 'a') {
        state.sprites = {};
        state.textVisible = false;
        state.pageHtml = '';
        updateTextboxUI();
      } else {
        delete state.sprites[cmd.pos];
      }
      await renderSprites();
      return false;

    case 'lsp':
      // Preserve frame images (e.g., data/f05.png) and render full-screen filters/CGs (system/*, cg/*)
      if (cmd.src && cmd.src.startsWith('data/')) {
        state.boxMode = 'box5';
        updateTextboxUI();
      } else if (cmd.src) {
        state.lspSprites[cmd.id] = {
          src: cmd.src,
          x: Number(cmd.x) || 0,
          y: Number(cmd.y) || 0,
          alpha: typeof cmd.alpha === 'number' ? cmd.alpha : 255,
        };
        await renderLspSprites();
      }
      return false;

    case 'msp':
      if (state.lspSprites[cmd.id]) {
        const entry = state.lspSprites[cmd.id];
        entry.x = (Number(entry.x) || 0) + (Number(cmd.dx) || 0);
        entry.y = (Number(entry.y) || 0) + (Number(cmd.dy) || 0);
        const existingImg = document.querySelector(`#lsp-layer .lsp-sprite[data-lsp-id="${cmd.id}"]`);
        if (existingImg) {
          existingImg.style.transitionDuration = state.skipping ? '0ms' : '110ms';
          existingImg.style.transitionTimingFunction = 'linear';
          existingImg.style.left = `${(entry.x / 800) * 100}%`;
          existingImg.style.top = `${(entry.y / 600) * 100}%`;
          if (!state.skipping) await sleep(100);
        } else {
          await renderLspSprites();
        }
      }
      return false;

    case 'overlay_text':
      state.textVisible = false;
      state.pageHtml = '';
      updateTextboxUI();
      state.overlayTexts.push({ id: cmd.id, text: cmd.text, color: cmd.color, x: cmd.x, y: cmd.y });
      renderOverlayTexts();
      if (!state.skipping) await sleep(500);
      return false;

    case 'csp': {
      const hadOverlay = cmd.id === -1
        ? state.overlayTexts.length > 0
        : state.overlayTexts.some((o) => o.id === cmd.id);
      if (hadOverlay && !state.skipping) {
        const sel = cmd.id === -1
          ? '#overlay-layer .overlay-text'
          : `#overlay-layer .overlay-text[data-overlay-id="${cmd.id}"]`;
        const nodes = document.querySelectorAll(sel);
        nodes.forEach((n) => n.classList.add('fading-out'));
        await sleep(500);
      }
      if (cmd.id === -1) {
        state.overlayTexts = [];
        state.lspSprites = {};
      } else {
        state.overlayTexts = state.overlayTexts.filter((o) => o.id !== cmd.id);
        delete state.lspSprites[cmd.id];
      }
      renderOverlayTexts();
      await renderLspSprites();
      return false;
    }

    case 'bgm':
      await playBgm(cmd.src, cmd.loop !== false);
      return false;

    case 'bgm_stop':
      stopBgm();
      return false;

    case 'voice':
      if (cmd.channel && cmd.channel !== 0) {
        await playSfx(cmd.channel, cmd.src, !!cmd.loop, 'voice');
      } else {
        await playVoice(cmd.src);
      }
      return false;

    case 'sfx':
      await playSfx(cmd.channel || 1, cmd.src, !!cmd.loop);
      return false;

    case 'audio_stop':
      stopAudioChannel(cmd.channel || 0);
      return false;

    case 'gosub':
      if (cmd.target === 'box5') {
        state.boxMode = 'box5';
        updateTextboxUI();
      } else if (cmd.target === 'box9') {
        state.boxMode = 'box9';
        updateTextboxUI();
      } else if (cmd.target === 'flash1') {
        // 00.utf *flash1 uses `for %0=1 to 3` + `add %0,1` inside loop -> flashes twice
        await playFlash('#ffffff', 2);
      } else if (cmd.target === 'flash2') {
        await playFlash('#ffffff', 1);
      } else if (cmd.target === 'flash3') {
        await playFlash('#ff0000', 1);
      } else if (cmd.target === 'staff') {
        await playStaffRoll();
      }
      return false;

    case 'goto': {
      const targetIp = state.story.labels[cmd.target];
      if (typeof targetIp === 'number') {
        state.ip = targetIp;
      }
      return false;
    }

    case 'mov':
      state.vars[cmd.var] = cmd.val;
      if (cmd.var.startsWith('end') || cmd.var.startsWith('cgset_')) {
        state.unlocks[cmd.var] = cmd.val;
        saveJSON(UNLOCKS_KEY, state.unlocks);
      }
      return false;

    case 'wait':
      if (!state.skipping) await sleep(Math.min(cmd.ms, 3000));
      return false;

    case 'text_vis':
      state.textVisible = cmd.show;
      updateTextboxUI();
      return false;

    case 'skip_off':
      state.skipping = false;
      $('btn-skip').classList.remove('active');
      return false;

    case 'br':
      state.pageHtml += '<span class="para-break"></span>';
      updateTextboxUI();
      return false;

    case 'text': {
      const clean = cmd.text;
      state.backlog.push(stripSayaTags(clean));
      if (state.backlog.length > 200) state.backlog.shift();
      state.textVisible = true;
      state.pendingClear = cmd.clear;

      const baseHtml = state.pageHtml;
      const finalHtml = baseHtml + formatSayaText(clean);
      const rawSpeed = state.settings.textSpeed;
      const speedMs = (rawSpeed === undefined || rawSpeed === null || Number.isNaN(Number(rawSpeed)))
        ? 24
        : Math.max(0, Math.min(100, Number(rawSpeed)));

      if (state.skipping || speedMs === 0) {
        state.pageHtml = finalHtml;
      } else {
        // Real letter-by-letter typewriter matching Ponscripter
        const myToken = ++typeRunToken;
        let skipRequested = false;
        activeTypeSkip = () => { skipRequested = true; };

        // Parse plain text & italic (~i~...~i~) segments
        const plainChars = [];
        let inItalic = false;
        let i = 0;
        while (i < clean.length) {
          if (clean.startsWith('~i~', i)) {
            inItalic = !inItalic;
            i += 3;
            continue;
          }
          const cp = clean.codePointAt(i);
          const ch = String.fromCodePoint(cp);
          plainChars.push({ ch, italic: inItalic });
          i += ch.length;
        }

        const box = $('textbox');
        const contentEl = $('text-content');
        box.classList.remove('hidden');
        box.classList.toggle('box5', state.boxMode === 'box5');
        box.classList.toggle('box9', state.boxMode !== 'box5');
        $('next-indicator').classList.add('hidden');

        let typedHtml = '';
        let openEm = false;
        for (let idx = 0; idx < plainChars.length; idx++) {
          if (myToken !== typeRunToken) {
            activeTypeSkip = null;
            return true;
          }
          if (skipRequested) break;
          const { ch, italic } = plainChars[idx];
          if (italic && !openEm) { typedHtml += '<em>'; openEm = true; }
          if (!italic && openEm) { typedHtml += '</em>'; openEm = false; }
          typedHtml += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch;
          contentEl.innerHTML = baseHtml + typedHtml + (openEm ? '</em>' : '');
          if (!tbUserScrolledUp) {
            box.scrollTop = box.scrollHeight;
          }
          syncTextboxScrollCue(box);
          let delay = speedMs;
          if (ch === '.' || ch === '!' || ch === '?') delay = speedMs * 4.2;
          else if (ch === ',' || ch === ';' || ch === ':') delay = speedMs * 2.2;
          await sleep(delay);
        }
        activeTypeSkip = null;
        if (myToken !== typeRunToken) return true;
        state.pageHtml = finalHtml;
      }

      state.waitingClick = cmd.wait;
      updateTextboxUI();
      if (cmd.wait) {
        writeAutoSave();
        preloadAhead(state.ip);
        scheduleNextIfNeeded();
        return true;
      }
      return false;
    }

    case 'choice': {
      writeAutoSave(Math.max(0, state.ip - 1));
      state.waitingChoice = true;
      state.waitingClick = false;
      state.skipping = false;
      $('btn-skip').classList.remove('active');
      const layer = $('choice-layer');
      layer.innerHTML = '';
      layer.classList.remove('hidden');

      const [f03Url, selectUrl] = await Promise.all([
        state.assets.getUrl('data/f03.png').catch(() => null),
        state.assets.getUrl('data/select.png').catch(() => null),
      ]);

      const panel = document.createElement('div');
      panel.className = f03Url ? 'choice-panel orig-f03' : 'choice-panel';
      if (f03Url) {
        panel.style.backgroundImage = `url("${f03Url}")`;
      }

      for (const opt of cmd.options) {
        const btn = document.createElement('button');
        btn.className = selectUrl ? 'choice-btn orig-select' : 'choice-btn';
        if (selectUrl) {
          const img = document.createElement('img');
          img.className = 'orig-select-img';
          img.src = selectUrl;
          img.alt = '';
          btn.appendChild(img);
          const span = document.createElement('span');
          span.className = 'orig-select-label';
          span.textContent = opt.text;
          btn.appendChild(span);
        } else {
          btn.textContent = opt.text;
        }
        btn.onclick = async () => {
          if (!state.waitingChoice) return;
          state.waitingChoice = false;
          playUiSfx('se_ch_click');
          panel.style.transition = 'opacity 2000ms ease';
          panel.style.opacity = '0';
          if (!state.skipping) await sleep(2000);
          layer.classList.add('hidden');
          layer.innerHTML = '';
          state.pageHtml = '';
          const targetIp = state.story.labels[opt.target];
          if (typeof targetIp === 'number') state.ip = targetIp;
          runLoop();
        };
        panel.appendChild(btn);
      }
      layer.appendChild(panel);
      return true;
    }

    case 'reset':
      returnToTitle();
      return true;

    default:
      return false;
  }
}

let runToken = 0;

function cancelActiveRun() {
  runToken++;
  typeRunToken++;
  activeTypeSkip = null;
  state.running = false;
}

async function runLoop() {
  if (state.running) return;
  const token = ++runToken;
  state.running = true;
  try {
    while (
      token === runToken &&
      state.ip < state.story.commands.length &&
      !state.waitingClick &&
      !state.waitingChoice
    ) {
      const cmd = state.story.commands[state.ip++];
      const pause = await execCommand(cmd);
      if (token !== runToken || pause) break;
    }
  } finally {
    if (token === runToken) state.running = false;
  }
}

function advance() {
  if (state.waitingChoice) return;
  if (activeTypeSkip) {
    activeTypeSkip();
    return;
  }
  if (!state.waitingClick) return;
  clearAutoSkipTimers();
  voiceToken++;
  try {
    state.voiceAudio.pause();
    state.voiceAudio.currentTime = 0;
  } catch {}
  state.waitingClick = false;
  if (state.pendingClear) {
    state.pageHtml = '';
    state.pendingClear = false;
  }
  updateTextboxUI();
  runLoop();
}

async function startNewGame() {
  await loadOriginalFontsAndCursors();
  cancelActiveRun();
  syncVarsFromSettings();
  state.ip = 0;
  state.pageHtml = '';
  state.backlog = [];
  state.sprites = {};
  state.lspSprites = {};
  state.overlayTexts = [];
  state.waitingClick = false;
  state.waitingChoice = false;
  state.boxMode = 'box9';
  state.textVisible = true;
  stopBgm();
  await renderSprites(0);
  await renderLspSprites();
  renderOverlayTexts();
  updateTextboxUI();
  showScreen('game');
  runLoop();
}

const processedSpriteCache = new Map();
async function makeTransparentTitleSprite(url, frames = 2) {
  const key = `${url}|${frames}`;
  if (processedSpriteCache.has(key)) return processedSpriteCache.get(key);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await new Promise((resolve) => {
    img.onload = resolve;
    img.onerror = resolve;
  });
  if (!img.naturalWidth || !img.naturalHeight) return null;
  let finalUrl = url;
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const id = ctx.getImageData(0, 0, c.width, c.height);
    const d = id.data;
    // Detect if the image already has real alpha transparency (top-left transparent or >2% transparent pixels)
    let transCount = 0;
    const sampleStep = 16;
    const totalSamples = Math.max(1, Math.floor(d.length / sampleStep));
    for (let i = 3; i < d.length; i += sampleStep) {
      if (d[i] < 240) transCount++;
    }
    const hasAlpha = d[3] < 240 || (transCount / totalSamples) > 0.02;
    if (!hasAlpha) {
      // Ponscripter :l left-corner colorkey transparency (top-left pixel color -> alpha 0)
      const kr = d[0], kg = d[1], kb = d[2];
      for (let i = 0; i < d.length; i += 4) {
        const dr = Math.abs(d[i] - kr);
        const dg = Math.abs(d[i + 1] - kg);
        const db = Math.abs(d[i + 2] - kb);
        const dist = dr + dg + db;
        if (dist <= 36) {
          d[i + 3] = 0;
        } else if (dist <= 90) {
          d[i + 3] = Math.round(((dist - 36) / 54) * 255);
        }
      }
      ctx.putImageData(id, 0, 0);
      finalUrl = c.toDataURL('image/png');
    }
  } catch {}
  const result = { url: finalUrl, width: img.naturalWidth, height: img.naturalHeight };
  processedSpriteCache.set(key, result);
  return result;
}

async function returnToTitle() {
  cancelActiveRun();
  clearAutoSkipTimers();
  state.sprites = {};
  state.lspSprites = {};
  state.overlayTexts = [];
  const sprEl = $('sprite-layer');
  if (sprEl) sprEl.innerHTML = '';
  const lspEl = $('lsp-layer');
  if (lspEl) lspEl.innerHTML = '';
  const ovEl = $('overlay-layer');
  if (ovEl) ovEl.innerHTML = '';
  state.autoPlay = false;
  state.skipping = false;
  $('btn-auto').classList.remove('active');
  $('btn-skip').classList.remove('active');
  state.waitingClick = false;
  state.waitingChoice = false;
  voiceToken++;
  for (const ch of sfxTokens.keys()) sfxTokens.set(ch, sfxTokens.get(ch) + 1);
  state.voiceAudio.pause();
  state.voiceAudio.currentTime = 0;
  for (const a of state.sfxAudios.values()) { a.pause(); a.currentTime = 0; }
  playBgm('sound/s02.ogg', true).catch(() => {});
  const titleBg = await state.assets.getUrl('cg/menu/title_back01.png');
  if (titleBg) $('title-bg').src = titleBg;
  const layer2Url = await state.assets.getUrl('cg/menu/title02.png');
  const layer1Url = await state.assets.getUrl('cg/menu/title01.png');
  const layer2El = $('title-layer-2');
  const layer1El = $('title-layer-1');
  if (layer2El) {
    if (layer2Url) {
      layer2El.src = layer2Url;
      layer2El.classList.remove('hidden');
    } else {
      layer2El.classList.add('hidden');
    }
  }
  if (layer1El) {
    if (layer1Url) {
      layer1El.src = layer1Url;
      layer1El.classList.remove('hidden');
    } else {
      layer1El.classList.add('hidden');
    }
  }
  // Never put the full 4:3 cover (cg/menu/title.png) into the small #title-logo box
  const titleLogoEl = $('title-logo');
  if (titleLogoEl) titleLogoEl.classList.add('hidden');
  if (layer1Url || layer2Url) {
    $('title-fallback')?.classList.add('hidden');
  } else {
    $('title-fallback')?.classList.remove('hidden');
  }
  // Unlock *saya_staff button when all 3 endings are cleared (00.utf:357,368)
  const staffBtn = $('btn-staff');
  if (staffBtn) {
    // %ending = soma de end1_clear/end2_clear/end3_clear (00.utf:152-157)
    const hasAllEnds = [1, 2, 3].every((n) => Number(state.unlocks?.[`end${n}_clear`]) === 1);
    staffBtn.classList.toggle('hidden', !hasAllEnds);
  }

  // Position and hydrate original 5-frame idle + 2-frame hover Ponscripter title buttons (00.utf:353-372)
  // Position real-font Cinzel title buttons at original 800x600 coordinates (zero PNG sprites)
  document.querySelectorAll('.orig-btn.real-font-btn').forEach((btn) => {
    const ms = Number(btn.dataset.idleMs) || 400;
    btn.style.setProperty('--idle-dur', `${ms * 8}ms`);
  });

  const origButtons = document.querySelectorAll('.orig-btn[data-sprite]');
  await Promise.all(Array.from(origButtons).map(async (btn) => {
    const x = Number(btn.dataset.x) || 0;
    const y = Number(btn.dataset.y) || 0;
    btn.style.left = `${(x / 800) * 100}%`;
    btn.style.top = `${(y / 600) * 100}%`;
    if (btn.classList.contains('sprite-ready')) return;
    const [spriteUrl, idleUrl] = await Promise.all([
      state.assets.getUrl(btn.dataset.sprite).catch(() => null),
      btn.dataset.idleSprite ? state.assets.getUrl(btn.dataset.idleSprite).catch(() => null) : Promise.resolve(null),
    ]);
    if (!spriteUrl && !idleUrl) return;
    const [procHover, procIdle] = await Promise.all([
      spriteUrl ? makeTransparentTitleSprite(spriteUrl, 2) : Promise.resolve(null),
      idleUrl ? makeTransparentTitleSprite(idleUrl, 5) : Promise.resolve(null),
    ]);
    if (procIdle) {
      const idleImg = document.createElement('img');
      idleImg.className = 'orig-btn-idle';
      idleImg.alt = '';
      idleImg.src = procIdle.url;
      const frameMs = Number(btn.dataset.idleMs) || 400;
      idleImg.style.setProperty('--idle-dur', `${frameMs * 8}ms`);
      btn.appendChild(idleImg);
      btn.classList.add('has-idle');
    }
    if (procHover && procHover.width > 0) {
      const img = document.createElement('img');
      img.className = 'orig-btn-img';
      img.alt = btn.getAttribute('aria-label') || '';
      img.src = procHover.url;
      const frameW = procHover.width / 2;
      btn.style.width = `${(frameW / 800) * 100}%`;
      btn.style.height = `${(procHover.height / 600) * 100}%`;
      btn.appendChild(img);
      btn.classList.add('sprite-ready');
    }
  }));

  loadOriginalFontsAndCursors();
  updateTitleResumeButton();
  showScreen('title');
  fitTitleButtons();
}

// Ancora cada botão do título no x/y original (800x600) e o mantém dentro do canvas 4:3,
// para que rótulos longos nunca sejam cortados pela borda (.title-canvas-4x3 tem overflow:hidden).
function fitTitleButtons() {
  const screenEl = $('title-screen');
  const canvas = document.querySelector('.title-canvas-4x3');
  if (!screenEl || !canvas || screenEl.classList.contains('hidden')) return;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (!W || !H) return;
  const margin = Math.round(W * 0.02);
  document.querySelectorAll('.orig-btn.real-font-btn').forEach((btn) => {
    if (btn.classList.contains('hidden')) return;
    const bw = btn.offsetWidth;
    const bh = btn.offsetHeight;
    const x = Number(btn.dataset.x) || 0;
    const y = Number(btn.dataset.y) || 0;
    let left = btn.dataset.anchor === 'center' ? (W - bw) / 2 : (x / 800) * W;
    let top = (y / 600) * H;
    left = Math.max(margin, Math.min(left, W - margin - bw));
    top = Math.max(margin, Math.min(top, H - margin - bh));
    btn.style.left = `${Math.round(left)}px`;
    btn.style.top = `${Math.round(top)}px`;
  });
}

function buildSaveSnapshot(backlogLimit = 25, ipOverride = null) {
  const preview = (state.backlog[state.backlog.length - 1] || 'Início').slice(0, 64);
  return {
    ip: typeof ipOverride === 'number' ? ipOverride : state.ip,
    currentBg: state.currentBg,
    sprites: { ...state.sprites },
    lspSprites: JSON.parse(JSON.stringify(state.lspSprites || {})),
    currentBgmSrc: state.currentBgmSrc,
    pageHtml: state.pageHtml,
    pendingClear: !!state.pendingClear,
    boxMode: state.boxMode,
    overlayTexts: [...state.overlayTexts],
    textVisible: state.textVisible,
    vars: { ...state.vars },
    backlog: state.backlog.slice(-backlogLimit),
    preview,
    ts: new Date().toLocaleString('pt-BR'),
  };
}

function writeAutoSave(ipOverride = null) {
  if (!state.story) return;
  if ($('game-screen').classList.contains('hidden')) return;
  saveJSON(AUTOSAVE_KEY, buildSaveSnapshot(60, ipOverride));
}

function getAutoSave() {
  return loadJSON(AUTOSAVE_KEY, null);
}

function getQuickSave() {
  return loadJSON(QUICKSAVE_KEY, null);
}

function updateTitleResumeButton() {
  const btn = $('btn-resume-auto');
  if (!btn) return;
  const auto = getAutoSave();
  btn.classList.toggle('hidden', !(auto && typeof auto.ip === 'number'));
  fitTitleButtons();
}

async function applySaveSnapshot(s) {
  if (!s) return;
  cancelActiveRun();
  closeModal();
  voiceToken++;
  for (const ch of sfxTokens.keys()) sfxTokens.set(ch, sfxTokens.get(ch) + 1);
  state.voiceAudio.pause();
  state.voiceAudio.currentTime = 0;
  for (const a of state.sfxAudios.values()) { a.pause(); a.currentTime = 0; }
  await enterFullscreenLandscape();
  const targetIp = Number.isInteger(s.ip) && s.ip >= 0 && s.ip < state.story.commands.length ? s.ip : 0;
  state.ip = targetIp;
  state.vars = { ...state.vars, ...(s.vars && typeof s.vars === 'object' ? s.vars : {}) };
  syncVarsFromSettings();
  state.sprites = { ...(s.sprites && typeof s.sprites === 'object' ? s.sprites : {}) };
  state.lspSprites = (() => {
    const clean = {};
    if (s.lspSprites && typeof s.lspSprites === 'object') {
      for (const [k, v] of Object.entries(s.lspSprites).slice(0, 12)) {
        if (!v || typeof v !== 'object' || typeof v.src !== 'string') continue;
        const src = v.src.trim().toLowerCase();
        if (!/^(cg|system|data)\//.test(src) || src.includes('..')) continue;
        clean[k] = {
          src,
          x: Number(v.x) || 0,
          y: Number(v.y) || 0,
          alpha: typeof v.alpha === 'number' ? Math.max(0, Math.min(255, v.alpha)) : 255,
        };
      }
    }
    return clean;
  })();
  state.pageHtml = sanitizePageHtml(s.pageHtml || '');
  state.pendingClear = !!s.pendingClear;
  state.boxMode = s.boxMode === 'box5' ? 'box5' : 'box9';
  state.overlayTexts = Array.isArray(s.overlayTexts)
    ? s.overlayTexts.slice(0, 10).filter((o) => o && typeof o.text === 'string').map((o) => ({
        id: Number.isFinite(Number(o.id)) ? Number(o.id) : 1,
        text: o.text.slice(0, 300),
        color: (typeof o.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(o.color)) ? o.color : '#ffffff',
        x: Number.isFinite(Number(o.x)) ? Number(o.x) : undefined,
        y: Number.isFinite(Number(o.y)) ? Number(o.y) : undefined,
      }))
    : [];
  state.textVisible = s.textVisible !== false;
  state.backlog = Array.isArray(s.backlog) ? s.backlog.slice(-60).map((x) => String(x)) : [];
  renderOverlayTexts();
  showScreen('game');
  await applyBg(typeof s.currentBg === 'string' ? s.currentBg : 'black', 200);
  await renderSprites();
  await renderLspSprites();
  if (typeof s.currentBgmSrc === 'string' && s.currentBgmSrc) await playBgm(s.currentBgmSrc, true);
  const nextCmd = state.story.commands[state.ip];
  if (nextCmd && nextCmd.type === 'choice') {
    state.waitingClick = false;
    state.waitingChoice = false;
    updateTextboxUI();
    runLoop();
    return;
  }
  state.waitingClick = true;
  state.waitingChoice = false;
  updateTextboxUI();
}

function getSaves() {
  const arr = loadJSON(SAVE_KEY, []);
  while (arr.length < MAX_SLOTS) arr.push(null);
  return arr.slice(0, MAX_SLOTS);
}

function saveSlot(idx) {
  const saves = getSaves();
  saves[idx] = buildSaveSnapshot();
  saveJSON(SAVE_KEY, saves);
  openSaveLoadModal('save');
}

async function loadSlot(idx) {
  const saves = getSaves();
  const s = saves[idx];
  if (!s) return;
  await applySaveSnapshot(s);
}

function openModal(title, renderBodyFn) {
  const modal = $('modal');
  const card = modal.querySelector('.modal-card');
  modal.classList.remove('has-saveload-bg');
  modal.style.backgroundImage = '';
  if (card) {
    if (window.__SAYA_F05_URL__) {
      card.style.backgroundImage = `url("${window.__SAYA_F05_URL__}")`;
      card.classList.add('has-original-frame');
    } else {
      card.style.backgroundImage = '';
      card.classList.remove('has-original-frame');
      state.assets.getUrl('data/f05.png').then((u) => {
        if (!u) return;
        window.__SAYA_F05_URL__ = u;
        card.style.backgroundImage = `url("${u}")`;
        card.classList.add('has-original-frame');
      }).catch(() => {});
    }
  }
  $('modal-title').textContent = title;
  const body = $('modal-body');
  body.innerHTML = '';
  body.classList.remove('is-slot-list');
  renderBodyFn(body);
  modal.classList.remove('hidden');
}

function closeModal() {
  const m = $('modal');
  m.classList.add('hidden');
  const card = m.querySelector('.modal-card');
  if (card) card.style.backgroundImage = '';
}

function openSaveLoadModal(mode) {
  openModal(mode === 'save' ? 'Salvar Jogo (30 slots)' : 'Carregar Jogo', (body) => {
    const modal = $('modal');
    state.assets.getUrl('cg/menu/title2.png').then((u) => {
      if (u && modal && !modal.classList.contains('hidden')) {
        modal.style.backgroundImage = `url("${u}")`;
        modal.classList.add('has-saveload-bg');
      }
    }).catch(() => {});
    const bar = document.createElement('div');
    bar.className = 'row';
    bar.style.marginBottom = '8px';

    if (mode === 'save') {
      const qs = document.createElement('button');
      qs.className = 'primary';
      qs.textContent = 'Save Rápido (Q.Save)';
      qs.onclick = () => {
        saveJSON(QUICKSAVE_KEY, buildSaveSnapshot());
        openSaveLoadModal('save');
      };
      bar.appendChild(qs);
    }

    const exp = document.createElement('button');
    exp.className = 'ghost';
    exp.textContent = 'Exportar saves (.json)';
    exp.onclick = async () => {
      const dump = {
        saves: getSaves(),
        autoSave: getAutoSave(),
        quickSave: getQuickSave(),
        unlocks: state.unlocks,
        exportedAt: new Date().toISOString(),
      };
      const filename = 'saya-saves-backup.json';
      const jsonText = JSON.stringify(dump, null, 2);

      // 1. Native Android APK bridge (Storage Access Framework: no permissions needed)
      if (window.SayaNative && typeof window.SayaNative.saveFile === 'function') {
        try {
          window.SayaNative.saveFile(filename, jsonText);
          return;
        } catch {}
      }

      // 2. Mobile browser Web Share API fallback (older APKs without SayaNative or iOS/Android browsers)
      const blob = new Blob([jsonText], { type: 'application/json' });
      if (isMobileDevice() && navigator.canShare) {
        try {
          const file = new File([blob], filename, { type: 'application/json' });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: 'Saya no Uta — Backup de Saves' });
            return;
          }
        } catch {}
      }

      // 3. Desktop browser download (revoke blob AFTER browser starts saving)
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => {
        try { URL.revokeObjectURL(objUrl); } catch {}
      }, 5000);
    };
    bar.appendChild(exp);

    const imp = document.createElement('button');
    imp.className = 'ghost';
    imp.textContent = 'Importar backup';
    const fileIn = document.createElement('input');
    fileIn.type = 'file';
    fileIn.accept = '.json,application/json';
    fileIn.className = 'hidden';
    fileIn.onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        if (Array.isArray(parsed.saves)) saveJSON(SAVE_KEY, parsed.saves.slice(0, MAX_SLOTS));
        if (parsed.autoSave) saveJSON(AUTOSAVE_KEY, parsed.autoSave);
        if (parsed.quickSave) saveJSON(QUICKSAVE_KEY, parsed.quickSave);
        if (parsed.unlocks) {
          state.unlocks = { ...state.unlocks, ...parsed.unlocks };
          saveJSON(UNLOCKS_KEY, state.unlocks);
        }
        updateTitleResumeButton();
        openSaveLoadModal(mode);
      } catch {
        showNoticeModal('Backup inválido', 'O arquivo selecionado não é um backup válido de saves.');
      }
    };
    imp.onclick = () => fileIn.click();
    bar.appendChild(imp);
    bar.appendChild(fileIn);
    body.appendChild(bar);

    // Lista: uma linha por slot (número | trecho do texto + data | ação).
    // A barra de ferramentas fica fixa em cima e só a lista rola.
    body.classList.add('is-slot-list');
    const list = document.createElement('div');
    list.className = 'slot-list';

    const addRow = ({ badge, title, snap, kind, action, onPick }) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `slot-row${snap ? ' is-filled' : ' is-empty'}${kind ? ` is-${kind}` : ''}`;
      const num = document.createElement('span');
      num.className = 'slot-num';
      num.textContent = badge;
      const main = document.createElement('span');
      main.className = 'slot-main';
      const preview = document.createElement('span');
      preview.className = 'slot-preview';
      preview.textContent = snap ? (snap.preview || 'Início') : '— Vazio —';
      main.appendChild(preview);
      const meta = document.createElement('span');
      meta.className = 'slot-time';
      meta.textContent = snap ? `${title} · ${snap.ts || ''}` : title;
      main.appendChild(meta);
      const act = document.createElement('span');
      act.className = 'slot-action';
      act.textContent = action;
      row.append(num, main, act);
      if (mode === 'load' && !snap) row.disabled = true;
      else row.onclick = onPick;
      list.appendChild(row);
    };

    if (mode === 'load') {
      const auto = getAutoSave();
      if (auto) {
        addRow({ badge: 'AUTO', title: 'AutoSave', snap: auto, kind: 'auto', action: 'Carregar', onPick: () => applySaveSnapshot(auto) });
      }
      const q = getQuickSave();
      if (q) {
        addRow({ badge: 'Q', title: 'Quick Save', snap: q, kind: 'quick', action: 'Carregar', onPick: () => applySaveSnapshot(q) });
      }
    }

    getSaves().forEach((snap, idx) => {
      addRow({
        badge: String(idx + 1).padStart(2, '0'),
        title: `Slot ${idx + 1}`,
        snap,
        action: mode === 'save' ? (snap ? 'Sobrescrever' : 'Salvar') : 'Carregar',
        onPick: () => {
          if (mode === 'load') { loadSlot(idx); return; }
          if (!snap) { saveSlot(idx); return; }
          showConfirmModal(
            `Sobrescrever Slot ${idx + 1}?`,
            `Este slot já tem um save (${snap.ts || 'sem data'}): "${snap.preview || 'Início'}". O save antigo será perdido.`,
            'Sobrescrever',
            () => saveSlot(idx),
            () => openSaveLoadModal('save'),
          );
        },
      });
    });
    body.appendChild(list);
  });
}

function openBacklogModal() {
  openModal('Histórico de Mensagens', (body) => {
    if (!state.backlog.length) {
      body.innerHTML = '<p style="color:var(--muted)">Nenhuma mensagem ainda.</p>';
      return;
    }
    for (const line of state.backlog.slice(-80)) {
      const div = document.createElement('div');
      div.className = 'backlog-entry';
      div.textContent = line;
      body.appendChild(div);
    }
    setTimeout(() => { body.scrollTop = body.scrollHeight; }, 10);
  });
}

function showNoticeModal(title, message) {
  openModal(title, (body) => {
    const p = document.createElement('p');
    p.className = 'dialog-msg';
    p.textContent = message;
    const row = document.createElement('div');
    row.className = 'row dialog-actions';
    const ok = document.createElement('button');
    ok.className = 'primary';
    ok.textContent = 'OK';
    ok.onclick = closeModal;
    row.appendChild(ok);
    body.appendChild(p);
    body.appendChild(row);
  });
}

function showConfirmModal(title, message, confirmLabel = 'Confirmar', onConfirm = null, onCancel = null) {
  openModal(title, (body) => {
    const p = document.createElement('p');
    p.className = 'dialog-msg';
    p.textContent = message;
    const row = document.createElement('div');
    row.className = 'row dialog-actions';
    const cancel = document.createElement('button');
    cancel.className = 'ghost';
    cancel.textContent = 'Cancelar';
    cancel.onclick = typeof onCancel === 'function' ? onCancel : closeModal;
    const yes = document.createElement('button');
    yes.className = 'primary';
    yes.textContent = confirmLabel || 'Confirmar';
    yes.onclick = async () => {
      closeModal();
      if (typeof onConfirm === 'function') await onConfirm();
    };
    row.appendChild(cancel);
    row.appendChild(yes);
    body.appendChild(p);
    body.appendChild(row);
  });
}

function syncSliderFill(el) {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const val = Number(el.value || 0);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--pct', `${pct}%`);
}

function openSettingsModal() {
  openModal('Configurações', (body) => {
    const fontScale = state.settings.fontScale || 100;
    const lineHeight = Math.max(1.10, Math.min(2.20, Number(state.settings.lineHeight) || 1.65));
    body.innerHTML = `
      <label class="saya-toggle-row" for="opt-gro">
        <span class="saya-toggle-label">Filtrar imagens grotescas (%gro)</span>
        <span class="saya-toggle">
          <input type="checkbox" id="opt-gro" ${state.settings.gro ? 'checked' : ''}>
          <span class="saya-toggle-track"></span>
        </span>
      </label>
      <div class="field">
        <div class="field-head"><span>Música (BGM)</span><span id="lbl-bgm">${Math.round(state.settings.volBgm * 100)}%</span></div>
        <input class="saya-slider" type="range" id="opt-bgm" min="0" max="1" step="0.05" value="${state.settings.volBgm}">
      </div>
      <div class="field">
        <div class="field-head"><span>Vozes</span><span id="lbl-voice">${Math.round(state.settings.volVoice * 100)}%</span></div>
        <input class="saya-slider" type="range" id="opt-voice" min="0" max="1" step="0.05" value="${state.settings.volVoice}">
      </div>
      <div class="field">
        <div class="field-head"><span>Efeitos (SFX)</span><span id="lbl-sfx">${Math.round(state.settings.volSfx * 100)}%</span></div>
        <input class="saya-slider" type="range" id="opt-sfx" min="0" max="1" step="0.05" value="${state.settings.volSfx}">
      </div>
      <div class="field">
        <div class="field-head"><span>Velocidade do texto</span><span id="lbl-ts">${state.settings.textSpeed ?? 24} ms</span></div>
        <input class="saya-slider" type="range" id="opt-ts" min="0" max="70" step="1" value="${state.settings.textSpeed ?? 24}">
      </div>
      <div class="field">
        <div class="field-head"><span>Tamanho da fonte</span><span id="lbl-font">${fontScale}%</span></div>
        <input class="saya-slider" type="range" id="opt-font" min="75" max="150" step="5" value="${fontScale}">
      </div>
      <div class="field">
        <div class="field-head"><span>Entrelinhas</span><span id="lbl-lh">${lineHeight.toFixed(2)}×</span></div>
        <input class="saya-slider" type="range" id="opt-lh" min="1.10" max="2.20" step="0.05" value="${lineHeight.toFixed(2)}">
      </div>
      <div class="row" style="margin-top:10px; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; border-top:1px solid rgba(255,255,255,0.08); padding-top:10px;">
        <span style="font-size:0.78rem; color:var(--muted, #9bb3a4); line-height:1.35;">${window.__SAYA_OFFLINE_LITE__ ? 'Versão: APK Offline (Lite)' : (window.__SAYA_OFFLINE_APK__ ? 'Versão: APK Offline (Completa)' : 'Versão: Web / PWA')}<br>Porte por Araregi</span>
        <button id="opt-clear-cache" class="ghost">Limpar Cache</button>
      </div>
    `;
    body.querySelectorAll('.saya-slider').forEach(syncSliderFill);

    body.querySelector('#opt-gro').onchange = (e) => {
      state.settings.gro = e.target.checked ? 1 : 0;
      syncVarsFromSettings();
      saveJSON(SETTINGS_KEY, state.settings);
      const stage = $('stage');
      if (stage) stage.classList.toggle('dim-grotesque', Boolean(state.settings.gro));
    };
    body.querySelector('#opt-bgm').oninput = (e) => {
      syncSliderFill(e.target);
      state.settings.volBgm = Number(e.target.value);
      body.querySelector('#lbl-bgm').textContent = `${Math.round(state.settings.volBgm * 100)}%`;
      syncVarsFromSettings();
      saveJSON(SETTINGS_KEY, state.settings);
    };
    body.querySelector('#opt-voice').oninput = (e) => {
      syncSliderFill(e.target);
      state.settings.volVoice = Number(e.target.value);
      body.querySelector('#lbl-voice').textContent = `${Math.round(state.settings.volVoice * 100)}%`;
      syncVarsFromSettings();
      saveJSON(SETTINGS_KEY, state.settings);
    };
    body.querySelector('#opt-ts').oninput = (e) => {
      syncSliderFill(e.target);
      state.settings.textSpeed = Number(e.target.value);
      body.querySelector('#lbl-ts').textContent = `${state.settings.textSpeed} ms`;
      saveJSON(SETTINGS_KEY, state.settings);
    };
    body.querySelector('#opt-font').oninput = (e) => {
      syncSliderFill(e.target);
      state.settings.fontScale = Number(e.target.value);
      body.querySelector('#lbl-font').textContent = `${state.settings.fontScale}%`;
      applyFontScale();
      saveJSON(SETTINGS_KEY, state.settings);
    };
    body.querySelector('#opt-lh').oninput = (e) => {
      syncSliderFill(e.target);
      state.settings.lineHeight = Math.max(1.10, Math.min(2.20, Number(e.target.value) || 1.65));
      body.querySelector('#lbl-lh').textContent = `${state.settings.lineHeight.toFixed(2)}×`;
      applyFontScale();
      saveJSON(SETTINGS_KEY, state.settings);
    };
    body.querySelector('#opt-sfx').oninput = (e) => {
      syncSliderFill(e.target);
      state.settings.volSfx = Number(e.target.value);
      body.querySelector('#lbl-sfx').textContent = `${Math.round(state.settings.volSfx * 100)}%`;
      syncVarsFromSettings();
      saveJSON(SETTINGS_KEY, state.settings);
    };
    body.querySelector('#opt-clear-cache').onclick = () => {
      showConfirmModal(
        'Limpar cache local',
        'Apagar todos os assets salvos neste navegador? Você precisará baixar ou importar o pacote novamente.',
        'Apagar',
        async () => {
          await state.assets.clearAll();
          setStatus('Cache limpo. Escolha uma pasta ou importe o pacote novamente.');
          showScreen('setup');
        }
      );
    };
  });
}

function openGalleryModal() {
  openModal('Galeria de CG', (body) => {
    const card = $('modal')?.querySelector('.modal-card');
    if (card) {
      state.assets.getUrl('cg/menu/cg_back.jpg').then((bgUrl) => {
        if (bgUrl) {
          card.style.backgroundImage = `linear-gradient(rgba(6,4,8,0.68), rgba(6,4,8,0.82)), url("${bgUrl}")`;
          card.style.backgroundSize = 'cover';
          card.style.backgroundPosition = 'center';
        }
      }).catch(() => {});
    }
    const grid = document.createElement('div');
    grid.className = 'cg-grid';
    const cgs = (state.story?.cgGallery || []).slice(0, 120);

    const loadThumb = async (card, src) => {
      if (card.dataset.loaded) return;
      card.dataset.loaded = '1';
      const url = await state.assets.getUrl(src);
      if (!url) return;
      const img = document.createElement('img');
      img.src = url;
      img.loading = 'lazy';
      card.appendChild(img);
      card.onclick = () => {
        const viewer = document.createElement('div');
        viewer.className = 'modal cg-viewer';
        viewer.style.zIndex = '60';
        const full = document.createElement('img');
        full.src = url;
        full.alt = src;
        full.style.cssText = 'max-width:96vw;max-height:94dvh;border-radius:4px;border:1px solid rgba(184,41,63,0.45);box-shadow:0 20px 60px rgba(0,0,0,0.9);';
        viewer.appendChild(full);
        viewer.onclick = () => viewer.remove();
        document.body.appendChild(viewer);
      };
    };

    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries, obs) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            obs.unobserve(entry.target);
            loadThumb(entry.target, entry.target.dataset.src);
          }
        }, { root: body, rootMargin: '120px' })
      : null;

    cgs.forEach((src) => {
      const card = document.createElement('div');
      card.className = 'cg-thumb';
      card.dataset.src = src;
      grid.appendChild(card);
      if (observer) observer.observe(card);
      else loadThumb(card, src);
    });
    body.appendChild(grid);
  });
}

function openOstModal() {
  openModal('Trilha Sonora (OST)', (body) => {
    const card = $('modal')?.querySelector('.modal-card');
    if (card) {
      state.assets.getUrl('cg/menu/sound_back.jpg').then((bgUrl) => {
        if (bgUrl) {
          card.style.backgroundImage = `linear-gradient(rgba(6,4,8,0.68), rgba(6,4,8,0.82)), url("${bgUrl}")`;
          card.style.backgroundSize = 'cover';
          card.style.backgroundPosition = 'center';
        }
      }).catch(() => {});
    }
    const tracks = state.story?.ost || [];
    tracks.forEach((src) => {
      const btn = document.createElement('button');
      btn.className = 'ghost';
      btn.style.justifyContent = 'flex-start';
      btn.textContent = `▶ ${src.replace('sound/', '')}`;
      btn.onclick = () => playBgm(src, true);
      body.appendChild(btn);
    });
    const stopBtn = document.createElement('button');
    stopBtn.textContent = '⏹ Parar música';
    stopBtn.onclick = () => stopBgm();
    body.appendChild(stopBtn);
  });
}

async function showFictionBurnOut(url, holdMs = 7000) {
  const screen = $('logo-screen');
  const imgEl = $('logo-img');
  if (!screen || !imgEl) return;

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) {
    await showLogoSequence([{ url, hold: holdMs }]);
    return;
  }

  const probe = new Image();
  probe.src = url;
  await new Promise((r) => {
    probe.onload = r;
    probe.onerror = r;
  });
  if (!probe.naturalWidth || !probe.naturalHeight) {
    await showLogoSequence([{ url, hold: holdMs }]);
    return;
  }

  // Show screen and fade image in cleanly
  screen.style.background = '#000000';
  imgEl.style.opacity = '0';
  imgEl.src = url;
  imgEl.classList.remove('hidden');
  showScreen('logo');

  let skipped = false;
  let rafId = 0;
  const onSkip = () => { skipped = true; };
  screen.addEventListener('pointerdown', onSkip, { once: true });

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;';

  try {
    // Wait a tick and fade in
    await sleep(30);
    imgEl.style.transition = `opacity ${BOOT_TIMING.fadeMs}ms ease`;
    imgEl.style.opacity = '1';
    const fadeStart = performance.now();
    while (!skipped && performance.now() - fadeStart < BOOT_TIMING.fadeMs) {
      await sleep(50);
    }
    imgEl.style.transition = '';
    imgEl.style.opacity = '1';

    // Hold visible (tap/click skips straight to burn)
    const holdStart = performance.now();
    while (!skipped && performance.now() - holdStart < holdMs) {
      await sleep(50);
    }

    // Prepare canvas matching the exact viewport & object-fit: contain image bounds
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.round(vw * dpr));
    canvas.height = Math.max(1, Math.round(vh * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const imgAspect = probe.naturalWidth / probe.naturalHeight;
    const viewAspect = vw / vh;
    let drawW = vw;
    let drawH = vh;
    if (imgAspect > viewAspect) {
      drawH = vw / imgAspect;
    } else {
      drawW = vh * imgAspect;
    }
    const drawX = (vw - drawW) / 2;
    const drawY = (vh - drawH) / 2;

    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, vw, vh);
    ctx.drawImage(probe, drawX, drawY, drawW, drawH);

    // Swap image for canvas seamlessly
    screen.appendChild(canvas);
    imgEl.style.opacity = '0';

    // Generate well-spaced serrated invisible-burn seeds across the image
    const maxDim = Math.hypot(drawW, drawH);
    const seeds = [];
    const totalSeeds = 7;
    const minDist = maxDim * 0.22;
    for (let i = 0; i < totalSeeds; i++) {
      let cx = drawX + drawW * 0.5;
      let cy = drawY + drawH * 0.5;
      for (let attempt = 0; attempt < 40; attempt++) {
        const candX = drawX + drawW * (0.10 + Math.random() * 0.80);
        const candY = drawY + drawH * (0.16 + Math.random() * 0.68);
        const farEnough = seeds.every((s) => Math.hypot(candX - s.cx, candY - s.cy) >= minDist);
        cx = candX;
        cy = candY;
        if (farEnough) break;
      }
      const spikes = 20 + Math.floor(Math.random() * 7);
      const jitter = [];
      for (let j = 0; j < spikes; j++) {
        const base = j % 2 === 0 ? 0.62 + Math.random() * 0.24 : 0.92 + Math.random() * 0.38;
        jitter.push(base);
      }
      seeds.push({
        cx,
        cy,
        delay: i < 2 ? Math.random() * 0.08 : 0.06 + Math.random() * 0.24,
        speed: 0.85 + Math.random() * 0.40,
        angle: Math.random() * Math.PI * 2,
        jitter,
      });
    }

    const traceJaggedHole = (targetCtx, s, r) => {
      const n = s.jitter.length;
      targetCtx.beginPath();
      for (let j = 0; j < n; j++) {
        const a = s.angle + (j / n) * Math.PI * 2;
        const rad = r * s.jitter[j];
        const x = s.cx + Math.cos(a) * rad;
        const y = s.cy + Math.sin(a) * rad;
        if (j === 0) targetCtx.moveTo(x, y);
        else targetCtx.lineTo(x, y);
      }
      targetCtx.closePath();
    };

    const burnDurMs = 1350;
    const burnStart = performance.now();

    await new Promise((resolve) => {
      const frame = (now) => {
        const t = Math.min(1, (now - burnStart) / burnDurMs);

        // Draw original image fresh each frame
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, vw, vh);
        ctx.drawImage(probe, drawX, drawY, drawW, drawH);

        // Pure black jagged invisible-burn holes (no reddish rim)
        ctx.fillStyle = '#000000';
        for (const s of seeds) {
          const local = (t - s.delay) / Math.max(0.18, 1 - s.delay);
          if (local <= 0) continue;
          const r = Math.pow(Math.min(1.25, local), 1.15) * maxDim * 0.34 * s.speed;
          if (r < 1) continue;
          traceJaggedHole(ctx, s, r);
          ctx.fill();
        }

        // Gentle fade to complete black in the final 18%
        if (t > 0.82) {
          ctx.fillStyle = `rgba(0, 0, 0, ${((t - 0.82) / 0.18).toFixed(3)})`;
          ctx.fillRect(0, 0, vw, vh);
        }

        if (t >= 1) {
          resolve();
          return;
        }
        rafId = requestAnimationFrame(frame);
      };
      rafId = requestAnimationFrame(frame);
    });
  } finally {
    if (rafId) cancelAnimationFrame(rafId);
    screen.removeEventListener('pointerdown', onSkip);
    if (canvas.parentNode) canvas.remove();
    imgEl.style.transition = '';
    imgEl.style.opacity = '0';
    imgEl.classList.add('hidden');
  }
}

async function init() {
  if (window.__SAYA_BROWSER_CHECK__) {
    await window.__SAYA_BROWSER_CHECK__;
  }
  if (window.__SAYA_BROWSER_INFO__?.missingRequired?.length) return;
  document.addEventListener('contextmenu', (e) => {
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    e.preventDefault();
  });
  document.addEventListener('dragstart', (e) => {
    if (e.target && (e.target.tagName === 'IMG' || e.target.tagName === 'VIDEO')) e.preventDefault();
  });
  if (isNativeAndroidApp()) {
    document.documentElement.classList.add('is-native-apk');
  }
  if (!window.__SAYA_OFFLINE_APK__ && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Mandatory gate BEFORE any runtime config, story.json, boot pack, or asset downloads!
  await waitForInstalledPwa();

  state.cfg = await loadRuntimeConfig();
  syncVarsFromSettings();

  try {
    const res = await fetch('/story.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.story = await res.json();
  } catch (e) {
    setStatus(`Erro ao carregar roteiro (story.json): ${e.message}. Recarregue a página.`);
    return;
  }

  // Wire setup buttons
  if (!state.assets.supportsFolderPicker()) {
    $('btn-pick-folder').classList.add('hidden');
  }

  if (state.cfg.zipUrl) {
    $('btn-download-cdn').classList.remove('hidden');
    $('btn-download-cdn').textContent = 'Baixar .zip da CDN configurada';
  }

  $('btn-reauth').onclick = async () => {
    try {
      setStatus('Solicitando permissão da pasta...');
      const info = await state.assets.reauthorizeFolder();
      setStatus(`Pasta "${info.folderName}" autorizada (${info.count} arquivos prontos).`);
      await returnToTitle();
    } catch (e) {
      setStatus(`Erro: ${e.message}`);
    }
  };

  $('btn-pick-folder').onclick = async () => {
    try {
      setStatus('Indexando pasta local...');
      const info = await state.assets.pickLocalFolder();
      setStatus(`Pasta "${info.folderName}" indexada (${info.count} arquivos). Lazy loading ativo!`);
      await returnToTitle();
    } catch (e) {
      setStatus(`Erro: ${e.message}`);
    }
  };

  $('zip-input').onchange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setProgress(true, 2, 'Preparando extração...');
      const info = await state.assets.importZipFile(file, ({ done, total, message }) => {
        const pct = total ? (done / total) * 100 : 10;
        setProgress(true, pct, message);
      }, { useProxy: state.cfg.useProxy });
      setProgress(true, 100, `Concluído: ${info.count} arquivos salvos!`);
      await returnToTitle();
    } catch (err) {
      setProgress(false);
      setStatus(`Erro ao descompactar: ${err.message}`);
    }
  };

  $('btn-import-zip').onclick = () => $('zip-input').click();

  $('btn-download-cdn').onclick = async () => {
    try {
      setProgress(true, 0, 'Conectando ao servidor...');
      const info = await state.assets.downloadAndImportZip(state.cfg.zipUrl, ({ done, total, message }) => {
        const pct = total ? (done / total) * 100 : 15;
        setProgress(true, pct, message);
      });
      setProgress(true, 100, `Concluído: ${info.count} arquivos salvos!`);
      await returnToTitle();
    } catch (err) {
      setProgress(false);
      setStatus(`Erro no download: ${err.message}`);
    }
  };

  // Wire title buttons
  $('btn-resume-auto').onclick = async () => {
    playUiSfx('se_ch_click');
    const auto = getAutoSave();
    if (!auto) return;
    await enterFullscreenLandscape();
    await applySaveSnapshot(auto);
  };
  // If browser blocked title BGM autoplay, start s02 on first user interaction on title screen
  $('title-screen').addEventListener('pointerdown', (e) => {
    if (e.target && e.target.closest && e.target.closest('button')) return;
    if (!$('title-screen').classList.contains('hidden') && state.bgmAudio.paused && state.currentBg !== '') {
      playBgm('sound/s02.ogg', true).catch(() => {});
    }
  }, { passive: true });

  $('btn-start').onclick = async () => {
    playUiSfx('se_ch_click');
    stopBgm();
    await enterFullscreenLandscape();
    // Original 00.utf:1652-1663 (*saya_start): white flash -> black (1000ms) -> fiction.jpg (4000ms) -> black (1000ms) -> *grotesque
    const logoScreen = $('logo-screen');
    if (logoScreen) {
      try {
        logoScreen.style.background = '#ffffff';
        showScreen('logo');
        await sleep(120);
        logoScreen.style.transition = 'background 1000ms ease';
        logoScreen.style.background = '#000000';
        await sleep(1000);
      } finally {
        logoScreen.style.background = '#000000';
        logoScreen.style.transition = '';
      }
    }
    const fictionUrl = await resolveBootOrAsset('cg/fiction.jpg');
    if (fictionUrl) {
      await showFictionBurnOut(fictionUrl, BOOT_TIMING.fictionHoldMs);
      await sleep(BOOT_TIMING.gapMs);
    }
    await promptGrotesqueChoice();
    await startNewGame();
  };
  $('btn-continue').onclick = () => { playUiSfx('se_ch_click'); openSaveLoadModal('load'); };
  $('btn-gallery').onclick = () => { playUiSfx('se_ch_click'); openGalleryModal(); };
  $('btn-ost').onclick = () => { playUiSfx('se_ch_click'); openOstModal(); };
  const staffBtnEl = $('btn-staff');
  if (staffBtnEl) staffBtnEl.onclick = () => { playUiSfx('se_ch_click'); openCreditsModal(); };
  $('btn-title-settings').onclick = () => { playUiSfx('se_ch_click'); openSettingsModal(); };
  const exitBtn = $('btn-exit');
  if (exitBtn) {
    exitBtn.onclick = () => {
      playUiSfx('se_ch_out');
      const isApk = isNativeAndroidApp();
      const msg = isApk
        ? 'Deseja sair do jogo?'
        : 'Deseja encerrar a sessão e fechar esta janela?';
      showConfirmModal('Sair do jogo', msg, 'Sair', () => {
        stopBgm();
        try {
          if (isApk && window.Capacitor?.Plugins?.App?.exitApp) {
            window.Capacitor.Plugins.App.exitApp();
            return;
          }
        } catch {}
        window.close();
        showNoticeModal(
          'Saya no Uta',
          isApk
            ? 'Você já pode fechar o aplicativo com segurança.'
            : 'Você pode fechar esta janela ou aba com segurança.'
        );
      });
    };
  }

  // Wire HUD buttons
  // Robust scroll-vs-tap guard so scrolling up in #textbox never accidentally advances the story
  const tb = $('textbox');
  let tbStartX = 0;
  let tbStartY = 0;
  let tbDragged = false;
  let tbScrollLockUntil = 0;

  tb.addEventListener('scroll', () => {
    const distFromBottom = tb.scrollHeight - tb.scrollTop - tb.clientHeight;
    tbUserScrolledUp = distFromBottom > 44;
    tbScrollLockUntil = performance.now() + 180;
    syncTextboxScrollCue(tb);
  }, { passive: true });

  tb.addEventListener('wheel', (e) => {
    if (tb.scrollHeight > tb.clientHeight) {
      e.stopPropagation();
      tbScrollLockUntil = performance.now() + 180;
    }
  }, { passive: true });

  tb.addEventListener('pointerdown', (e) => {
    tbStartX = e.clientX;
    tbStartY = e.clientY;
    tbDragged = false;
  }, { passive: true });

  tb.addEventListener('pointermove', (e) => {
    if (Math.hypot(e.clientX - tbStartX, e.clientY - tbStartY) > 10) {
      tbDragged = true;
    }
  }, { passive: true });

  tb.onclick = () => {
    if (tbDragged) { tbDragged = false; return; }
    if (performance.now() < tbScrollLockUntil) return;
    const sel = window.getSelection && window.getSelection().toString();
    if (sel && sel.trim().length > 0) return;
    // If scrolled up and user taps near bottom indicator, still allow advancing cleanly
    advance();
  };
  $('bg-layer').onclick = advance;
  $('btn-save').onclick = () => openSaveLoadModal('save');
  $('btn-load').onclick = () => openSaveLoadModal('load');
  $('btn-log').onclick = openBacklogModal;
  $('btn-auto').onclick = () => {
    state.autoPlay = !state.autoPlay;
    $('btn-auto').classList.toggle('active', state.autoPlay);
    scheduleNextIfNeeded();
  };
  $('btn-skip').onclick = () => {
    state.skipping = !state.skipping;
    $('btn-skip').classList.toggle('active', state.skipping);
    scheduleNextIfNeeded();
  };
  $('btn-settings').onclick = openSettingsModal;
  $('btn-home').onclick = returnToTitle;
  $('btn-enter-fullscreen').onclick = enterFullscreenLandscape;
  $('btn-gate-menu').onclick = returnToTitle;
  window.addEventListener('resize', updateOrientationGate);
  window.addEventListener('resize', fitTitleButtons);
  window.addEventListener('orientationchange', () => setTimeout(fitTitleButtons, 250));
  if (document.fonts) {
    document.fonts.ready.then(fitTitleButtons).catch(() => {});
    document.fonts.addEventListener?.('loadingdone', fitTitleButtons);
  }
  window.addEventListener('orientationchange', updateOrientationGate);
  document.addEventListener('fullscreenchange', updateOrientationGate);
  document.addEventListener('webkitfullscreenchange', updateOrientationGate);
  $('modal-close').onclick = () => { playUiSfx('se_ch_out'); closeModal(); };
  $('modal').addEventListener('click', (e) => {
    if (e.target === $('modal')) closeModal();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const cgViewer = document.querySelector('.cg-viewer');
      if (cgViewer) {
        cgViewer.remove();
        return;
      }
      if (!$('modal').classList.contains('hidden')) {
        closeModal();
        return;
      }
    }
    if (!$('modal').classList.contains('hidden')) return;
    if ($('game-screen').classList.contains('hidden')) return;
    if (isGateBlocking()) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      advance();
    }
  });

  // Auto-save + pause all audio whenever leaving the app/tab or locking screen on mobile
  let bgmWasPlayingOnHide = false;

  function pauseAllAudioForBackground() {
    if (state.currentBgmSrc && !state.bgmAudio.paused) {
      bgmWasPlayingOnHide = true;
    }
    state.bgmAudio.pause();
    state.voiceAudio.pause();
    for (const a of state.sfxAudios.values()) {
      a.pause();
    }
  }

  function resumeAudioOnForeground() {
    if (!bgmWasPlayingOnHide) return;
    bgmWasPlayingOnHide = false;
    if (state.settings.volBgm <= 0 || !state.currentBgmSrc) return;
    if ($('game-screen').classList.contains('hidden')) return;
    state.bgmAudio.play().catch(() => {});
  }

  function handleAppHide() {
    document.body.classList.add('app-paused');
    writeAutoSave();
    pauseAllAudioForBackground();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      handleAppHide();
    } else if (document.visibilityState === 'visible') {
      document.body.classList.remove('app-paused');
      resumeAudioOnForeground();
    }
  });
  window.addEventListener('pagehide', handleAppHide);
  window.addEventListener('pageshow', () => { document.body.classList.remove('app-paused'); resumeAudioOnForeground(); });
  document.addEventListener('freeze', handleAppHide);
  window.addEventListener('beforeunload', handleAppHide);

  async function applyCustomSplashWallpaper() {
    if (window.__SAYA_OFFLINE_APK__ === true) return;
    try {
      const res = await fetch('/api/wallpaper', { method: 'GET', cache: 'no-store' });
      if (!res.ok || bootPackCleaned) return;
      const blob = await res.blob();
      if (!blob || !blob.size || bootPackCleaned) return;
      const objUrl = URL.createObjectURL(blob);
      if (window.__SAYA_CUSTOM_WALLPAPER__) {
        try { URL.revokeObjectURL(window.__SAYA_CUSTOM_WALLPAPER__); } catch {}
      }
      const splashBg = document.querySelector('.cdn-splash-bg');
      if (splashBg) {
        splashBg.dataset.customWp = '1';
        splashBg.src = objUrl;
      }
      window.__SAYA_CUSTOM_WALLPAPER__ = objUrl;
    } catch {}
  }

  async function startAutoCdnDownload() {
    $('cdn-error-actions')?.classList.add('hidden');
    applyCustomSplashWallpaper();
    showScreen('cdn-splash');
    setCdnProgress(2, 'Conectando aos recursos...');
    try {
      const info = await state.assets.downloadAndImportZip(state.cfg.zipUrl, ({ done, total, message }) => {
        const pct = total ? (done / total) * 100 : 12;
        setCdnProgress(pct, message || 'Baixando recursos...');
      });
      setCdnProgress(100, `Pronto! ${info.count} arquivos carregados.`);
      await new Promise((r) => setTimeout(r, 320));
      cleanupBootPack();
      await returnToTitle();
    } catch (err) {
      setCdnProgress(0, `Falha ao baixar recursos: ${err.message}`);
      $('cdn-error-actions')?.classList.remove('hidden');
    }
  }

  const retryBtn = $('btn-cdn-retry');
  if (retryBtn) retryBtn.onclick = () => startAutoCdnDownload();
  const fallbackBtn = $('btn-cdn-fallback');
  if (fallbackBtn) {
    fallbackBtn.onclick = () => {
      setStatus('Use seu .zip / .enc ou pasta local, ou tente baixar da CDN novamente.');
      showScreen('setup');
    };
  }

  // Start loading tiny boot pack (/api/boot from Cloudflare KV) WITHOUT blocking *warning
  let bootPack = new Map();
  let bootPackCleaned = false;
  const bootPackPromise = loadBootPack().then((map) => {
    if (bootPackCleaned) {
      for (const u of map.values()) URL.revokeObjectURL(u);
      return map;
    }
    bootPack = map;
    const bootF03Now = map.get('data/f03.png');
    if (bootF03Now) window.__SAYA_F03_URL__ = bootF03Now;
    const bootF05Now = map.get('data/f05.png');
    if (bootF05Now) {
      window.__SAYA_F05_URL__ = bootF05Now;
      const warnInnerNow = document.querySelector('#warning-screen .warning-box');
      if (warnInnerNow && !warnInnerNow.classList.contains('is-box8')) {
        warnInnerNow.style.backgroundImage = `url("${bootF05Now}")`;
        warnInnerNow.classList.add('has-original-frame');
      }
    }
    if (typeof FontFace === 'function') {
      const fNorm = map.get('fonts/sazanamigothic-cyrillic.ttf');
      const fItal = map.get('fonts/dejavusanscondensed-oblique.ttf');
      if (fNorm) {
        new FontFace('SayaOriginal', `url("${fNorm}")`, { weight: '400', style: 'normal' })
          .load().then((ff) => document.fonts.add(ff)).catch(() => {});
      }
      if (fItal) {
        new FontFace('SayaOriginal', `url("${fItal}")`, { weight: '400', style: 'italic' })
          .load().then((ff) => document.fonts.add(ff)).catch(() => {});
      }
    }
    return map;
  });

  function cleanupBootPack() {
    if (bootPackCleaned) return;
    bootPackCleaned = true;
    const splashBg = document.querySelector('.cdn-splash-bg');
    if (splashBg && splashBg.src.startsWith('blob:')) splashBg.removeAttribute('src');
    if (window.__SAYA_CUSTOM_WALLPAPER__) {
      try { URL.revokeObjectURL(window.__SAYA_CUSTOM_WALLPAPER__); } catch {}
      window.__SAYA_CUSTOM_WALLPAPER__ = '';
    }
    const revokedUrls = new Set(bootPack.values());
    if (window.__SAYA_F03_URL__ && revokedUrls.has(window.__SAYA_F03_URL__)) {
      window.__SAYA_F03_URL__ = '';
    }
    if (window.__SAYA_F05_URL__ && revokedUrls.has(window.__SAYA_F05_URL__)) {
      window.__SAYA_F05_URL__ = '';
    }
    for (const u of revokedUrls) {
      try { URL.revokeObjectURL(u); } catch {}
    }
    bootPack.clear();
  }

  async function resolveBootOrAsset(relPath) {
    const norm = relPath.toLowerCase();
    if (!bootPackCleaned) {
      await bootPackPromise;
      if (bootPack.has(norm)) return bootPack.get(norm);
    }
    try {
      return await state.assets.getUrl(norm);
    } catch {
      return null;
    }
  }

  function playBootSfx(stem) {
    const url = bootPack.get(`sound/${stem}.ogg`) || bootPack.get(`sound/${stem}.mp3`);
    if (!url) return;
    try {
      const a = new Audio(url);
      a.volume = Math.max(0, Math.min(1, state.settings.volSfx ?? 0.8));
      a.play().catch(() => {});
    } catch {}
  }

  function showLogoSequence(urls, holdMs = BOOT_TIMING.logoHoldMs) {
    const valid = urls.filter(Boolean);
    if (!valid.length) return Promise.resolve();
    const screen = $('logo-screen');
    const img = $('logo-img');
    if (!screen || !img) return Promise.resolve();
    img.style.transitionDuration = `${BOOT_TIMING.fadeMs}ms`;

    return new Promise((resolve) => {
      let idx = 0;
      let skipped = false;
      let timer = null;
      const finish = () => {
        if (skipped) return;
        skipped = true;
        if (timer) clearTimeout(timer);
        img.classList.remove('visible');
        screen.onclick = null;
        resolve();
      };
      const step = async () => {
        if (skipped) return;
        if (idx >= valid.length) { finish(); return; }
        img.classList.remove('visible');
        const entry = valid[idx++];
        const nextUrl = typeof entry === 'string' ? entry : entry.url;
        const slideHold = (typeof entry === 'object' && typeof entry.hold === 'number') ? entry.hold : holdMs;
        img.src = nextUrl;
        try {
          if (typeof img.decode === 'function') await img.decode();
        } catch {}
        if (skipped) return;
        requestAnimationFrame(() => img.classList.add('visible'));
        // O "hold" só começa quando o fade-in termina; antes os dois corriam juntos e a imagem
        // praticamente nunca chegava a ficar 100% visível.
        timer = setTimeout(() => {
          img.classList.remove('visible');
          timer = setTimeout(step, BOOT_TIMING.fadeMs + BOOT_TIMING.gapMs);
        }, BOOT_TIMING.fadeMs + slideHold);
      };
      showScreen('logo');
      screen.onclick = () => {
        if (timer) clearTimeout(timer);
        step();
      };
      step();
    });
  }

  async function playStartupLogos() {
    await bootPackPromise;
    const getLogo = async (p) => (await state.assets.getUrl(p).catch(() => null)) || bootPack.get(p) || null;
    const logos = (await Promise.all([
      getLogo('cg/media_a.jpg'),
      getLogo('cg/media_b.jpg'),
      getLogo('cg/winki.png'),
    ])).filter(Boolean);
    if (logos.length) {
      await showLogoSequence(logos);
    }
    try {
      const mp4Url = await state.assets.getUrl('mpeg/nitro_logo.mp4');
      const vid = $('logo-video');
      const imgEl = $('logo-img');
      const screen = $('logo-screen');
      if (mp4Url && vid && screen) {
        if (imgEl) imgEl.classList.add('hidden');
        vid.src = mp4Url;
        vid.classList.remove('hidden');
        showScreen('logo');
        await new Promise((res) => {
          const finish = () => {
            vid.pause();
            vid.classList.add('hidden');
            if (imgEl) imgEl.classList.remove('hidden');
            screen.onclick = null;
            res();
          };
          vid.onended = finish;
          vid.onerror = finish;
          screen.onclick = finish;
          vid.muted = false;
          vid.volume = Math.max(0, Math.min(1, state.settings.volSfx ?? 0.8));
          vid.play().catch(() => {
            vid.muted = true;
            vid.play().catch(finish);
          });
        });
      }
    } catch {}
  }

  function showStartupWarningIfNeeded() {
    let accepted = false;
    try { accepted = localStorage.getItem('saya_lic_accepted') === '1'; } catch {}
    if (accepted) return playStartupLogos().then(() => true);

    const acceptBtn = $('btn-warn-accept');
    const declineBtn = $('btn-warn-decline');
    const actionsEl = $('warning-actions');
    const declinedMsg = $('warning-declined-msg');
    if (!acceptBtn || !declineBtn) return playStartupLogos().then(() => true);

    showScreen('warning');
    bootPackPromise.then(() => playBootSfx('se_ch_warning'));

    return new Promise((resolve) => {
      acceptBtn.onclick = async () => {
        playBootSfx('se_ch_click');
        try { localStorage.setItem('saya_lic_accepted', '1'); } catch {}
        await sleep(500);
        await playStartupLogos();
        resolve(true);
      };
      declineBtn.onclick = () => {
        playBootSfx('se_ch_out');
        const warnInnerDecline = document.querySelector('#warning-screen .warning-box');
        if (warnInnerDecline) warnInnerDecline.classList.add('hidden');
        if (declinedMsg) {
          declinedMsg.classList.remove('hidden');
          requestAnimationFrame(() => declinedMsg.classList.add('visible'));
        }
        resolve(false);
      };
    });
  }

  async function promptGrotesqueChoice() {
    let chosen = false;
    try { chosen = localStorage.getItem('saya_gro_prompted') === '1'; } catch {}
    if (chosen) return;
    const warnInner = document.querySelector('#warning-screen .warning-box');
    const warnBox = $('warning-screen');
    const titleEl = $('warning-title');
    const textEl = $('warning-text');
    const acceptBtn = $('btn-warn-accept');
    const declineBtn = $('btn-warn-decline');
    const actionsEl = $('warning-actions');
    const declinedMsg = $('warning-declined-msg');
    if (!warnBox || !titleEl || !textEl || !acceptBtn || !declineBtn) return;

    const prevTitle = titleEl.textContent;
    const prevHtml = textEl.innerHTML;
    const prevAccept = acceptBtn.textContent;
    const prevDecline = declineBtn.textContent;
    const prevBg = warnInner ? warnInner.style.backgroundImage : '';

    // Original 00.utf:1612 + 230-233 (*grotesque uses *box8 -> data/f03.png at 40,400)
    const f03Url = window.__SAYA_F03_URL__ || (await resolveBootOrAsset('data/f03.png'));
    if (warnInner) {
      warnInner.classList.remove('hidden');
      warnInner.classList.add('is-box8');
      if (f03Url) {
        warnInner.style.backgroundImage = `url("${f03Url}")`;
        warnInner.classList.add('has-original-frame');
      }
    }

    try { await loadOriginalFontsAndCursors(); } catch {}
    const groText = 'Diversas imagens grotescas aparecem nesta obra. Se você acha tais imagens perturbadoras, selecione a opção apropriada.';
    const leafHtml = (() => {
      const meta = cursorMeta.cur00 || cursorMeta.cur01;
      if (!meta) return '';
      return `<span class="leaf-cursor" style="width:${(meta.aspect * 1.15).toFixed(3)}em;height:1.15em;"><img class="leaf-cursor-sprite" src="${meta.url}" alt="" style="--cur-frames:${meta.frames};--cur-dur:${meta.durMs}ms;"></span>`;
    })();
    const wrapOption = (label) => `<span class="warn-btn-text">${label}</span>${leafHtml ? `<span class="warn-hover-leaf" aria-hidden="true">${leafHtml}</span>` : ''}`;

    titleEl.textContent = 'Aviso de Conteúdo';
    const groP = document.createElement('p');
    groP.className = 'gro-typewriter';
    const groSpan = document.createElement('span');
    groP.appendChild(groSpan);
    if (leafHtml) groP.insertAdjacentHTML('beforeend', leafHtml);
    textEl.innerHTML = '';
    textEl.appendChild(groP);

    acceptBtn.innerHTML = wrapOption('Não modificar imagens grotescas. (Padrão)');
    declineBtn.innerHTML = wrapOption('Diminuir brilho de imagens grotescas.');
    acceptBtn.classList.add('is-gro-option');
    declineBtn.classList.add('is-gro-option');
    if (actionsEl) actionsEl.classList.add('hidden');
    if (declinedMsg) {
      declinedMsg.classList.add('hidden');
      declinedMsg.classList.remove('visible');
    }
    showScreen('warning');

    return new Promise((resolve) => {
      let closed = false;
      let typingDone = false;
      let typeTimer = null;

      const setActiveOption = (btn) => {
        acceptBtn.classList.toggle('is-active', btn === acceptBtn);
        declineBtn.classList.toggle('is-active', btn === declineBtn);
      };

      const revealChoices = () => {
        if (typingDone || closed) return;
        typingDone = true;
        if (typeTimer) {
          clearTimeout(typeTimer);
          typeTimer = null;
        }
        groSpan.textContent = groText;
        groP.querySelector('.leaf-cursor')?.remove();
        warnBox.removeEventListener('pointerdown', onSkipType);
        if (actionsEl) actionsEl.classList.remove('hidden');
        setActiveOption(acceptBtn);
      };

      const onSkipType = (e) => {
        if (typingDone) return;
        e.preventDefault();
        revealChoices();
      };

      const onHoverAccept = () => setActiveOption(acceptBtn);
      const onHoverDecline = () => setActiveOption(declineBtn);
      acceptBtn.addEventListener('pointerenter', onHoverAccept);
      acceptBtn.addEventListener('focus', onHoverAccept);
      declineBtn.addEventListener('pointerenter', onHoverDecline);
      declineBtn.addEventListener('focus', onHoverDecline);
      warnBox.addEventListener('pointerdown', onSkipType);

      const speed = Math.max(0, Number(state.settings.textSpeed ?? 24));
      if (speed === 0) {
        revealChoices();
      } else {
        let idx = 0;
        const step = () => {
          if (closed || typingDone) return;
          idx += 1;
          groSpan.textContent = groText.slice(0, idx);
          if (idx >= groText.length) {
            typeTimer = setTimeout(revealChoices, 180);
            return;
          }
          typeTimer = setTimeout(step, speed);
        };
        typeTimer = setTimeout(step, speed);
      }

      const done = (dim) => {
        if (closed) return;
        closed = true;
        if (typeTimer) clearTimeout(typeTimer);
        warnBox.removeEventListener('pointerdown', onSkipType);
        acceptBtn.removeEventListener('pointerenter', onHoverAccept);
        acceptBtn.removeEventListener('focus', onHoverAccept);
        declineBtn.removeEventListener('pointerenter', onHoverDecline);
        declineBtn.removeEventListener('focus', onHoverDecline);
        acceptBtn.classList.remove('is-gro-option', 'is-active');
        declineBtn.classList.remove('is-gro-option', 'is-active');
        playUiSfx('se_ch_click');
        try { localStorage.setItem('saya_gro_prompted', '1'); } catch {}
        state.settings.gro = dim ? 1 : 0;
        syncVarsFromSettings();
        saveJSON(SETTINGS_KEY, state.settings);
        const stage = $('stage');
        if (stage) stage.classList.toggle('dim-grotesque', Boolean(state.settings.gro));
        if (warnInner) {
          warnInner.classList.remove('is-box8');
          warnInner.style.backgroundImage = prevBg;
        }
        titleEl.textContent = prevTitle;
        textEl.innerHTML = prevHtml;
        acceptBtn.textContent = prevAccept;
        declineBtn.textContent = prevDecline;
        resolve();
      };
      acceptBtn.onclick = () => done(false);
      declineBtn.onclick = () => done(true);
    });
  }

  try {
    if (screen.orientation?.lock) {
      screen.orientation.lock('landscape').catch(() => {});
    }
  } catch {}
  updateOrientationGate();

  // Initialize IndexedDB BEFORE *warning and playStartupLogos so cached logos (media_a, media_b, winki, nitro_logo.mp4) and f05.png ALWAYS load even if /api/boot fails!
  const assetState = await state.assets.init();
  if (assetState.ready) {
    state.assets.getUrl('data/f05.png').then((u) => {
      if (!u) return;
      window.__SAYA_F05_URL__ = u;
      const warnInner = document.querySelector('#warning-screen .warning-box');
      if (warnInner && !warnInner.classList.contains('is-box8')) {
        warnInner.style.backgroundImage = `url("${u}")`;
        warnInner.classList.add('has-original-frame');
      }
    }).catch(() => {});
  }

  // Show *warning immediately & play startup logos (*logo)
  const licOk = await showStartupWarningIfNeeded();
  if (!licOk) return;
  if (!assetState.ready && !assetState.needsReauth) {
    await bootPackPromise;
  }
  const stageEl = $('stage');
  if (stageEl) stageEl.classList.toggle('dim-grotesque', Boolean(state.settings.gro));
  if (assetState.ready) {
    cleanupBootPack();
    await returnToTitle();
  } else if (assetState.needsReauth) {
    $('btn-reauth').classList.remove('hidden');
    $('btn-reauth').textContent = `Reautorizar pasta "${assetState.folderName}"`;
    setStatus(`A pasta "${assetState.folderName}" já está configurada. Clique em "Reautorizar" para continuar com lazy loading.`);
    showScreen('setup');
  } else if (state.cfg.zipUrl) {
    if (assetState.incomplete) {
      setCdnProgress(0, 'Download anterior incompleto detectado. Baixando tudo novamente...');
    }
    await startAutoCdnDownload();
  } else {
    setStatus('Selecione o arquivo .zip do jogo (ou uma pasta local no Chrome) para começar.');
    showScreen('setup');
  }
}

init();

// Lock browser zoom (PC Ctrl/Cmd +/-/0/wheel & mobile pinch/gesture)
(() => {
  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) e.preventDefault();
  }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '-' || e.key === '=' || e.key === '0' || e.code === 'NumpadAdd' || e.code === 'NumpadSubtract')) {
      e.preventDefault();
    }
  }, { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1) e.preventDefault();
  }, { passive: false });
})();

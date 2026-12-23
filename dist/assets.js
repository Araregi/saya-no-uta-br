/**
 * AssetLoader: Hybrid lazy-loading manager for Saya no Uta Web Port.
 * Supports:
 *  1) Local Folder (File System Access API) with persisted handle + reauthorization prompt
 *  2) Local .zip file (streaming unzip via fflate -> IndexedDB persistence + lazy ObjectURL cache)
 *  3) CDN .zip URL (configured via /admin -> config.json or localStorage override)
 */

const DB_NAME = 'saya-assets-db';
const DB_VERSION = 1;
const STORE_FILES = 'files';
const STORE_META = 'meta';
const ALLOWED_ROOTS = new Set(['cg', 'data', 'system', 'fonts', 'sound', 'voice', 'mpeg']);
const SKIP_EXTS = ['.exe', '.ico', '.sfl', '.utf', '.txt', '.bat', '.sh'];
const FFLATE_CDN = 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js';
const ENC_MAGIC = new Uint8Array([0x53, 0x41, 0x59, 0x41, 0x45, 0x30, 0x30, 0x31]); // "SAYAE001"

function hasBytesPrefix(buf, prefix) {
  if (!buf || buf.byteLength < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (buf[i] !== prefix[i]) return false;
  }
  return true;
}

function hexToBytes(hex) {
  const clean = String(hex || '').trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Chave de descriptografia inválida.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function fetchAssetKey() {
  const res = await fetch('/api/asset-key', { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.keyHex) {
    throw new Error(data.error || `Falha ao obter chave de descriptografia (HTTP ${res.status}).`);
  }
  const rawKey = hexToBytes(data.keyHex);
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
}

/**
 * Streaming chunked AES-256-GCM decryptor (format SAYAE001):
 * Header: 8-byte magic "SAYAE001" + 4-byte uint32 BE chunkSize
 * Chunk:  12-byte IV + 4-byte uint32 BE ciphertextLen + ciphertext (with 16-byte GCM tag, AAD = uint32 BE chunkIndex)
 */
async function createSayaDecryptStream(cryptoKey, onPlainChunk) {
  // O(N) chunk queue: avoids quadratic reallocation/copying on 4 MB blocks
  let parts = [];
  let totalLen = 0;
  let headerParsed = false;
  let chunkIndex = 0;

  const append = (chunk) => {
    if (!chunk || !chunk.byteLength) return;
    parts.push(chunk);
    totalLen += chunk.byteLength;
  };

  const peekBytes = (n) => {
    if (totalLen < n) return null;
    if (parts[0].byteLength >= n) return parts[0].subarray(0, n);
    const out = new Uint8Array(n);
    let copied = 0;
    for (const part of parts) {
      const take = Math.min(n - copied, part.byteLength);
      out.set(part.subarray(0, take), copied);
      copied += take;
      if (copied >= n) break;
    }
    return out;
  };

  const consumeBytes = (n) => {
    const out = new Uint8Array(n);
    let copied = 0;
    while (copied < n && parts.length) {
      const head = parts[0];
      const take = Math.min(n - copied, head.byteLength);
      out.set(head.subarray(0, take), copied);
      copied += take;
      if (take === head.byteLength) {
        parts.shift();
      } else {
        parts[0] = head.subarray(take);
      }
    }
    totalLen -= n;
    return out;
  };

  const drain = async () => {
    if (!headerParsed) {
      if (totalLen < 12) return;
      const hdr = consumeBytes(12);
      if (!hasBytesPrefix(hdr, ENC_MAGIC)) {
        throw new Error('Cabeçalho SAYAE001 inválido no arquivo encriptado.');
      }
      headerParsed = true;
    }
    while (totalLen >= 16) {
      const frameHdr = peekBytes(16);
      const ctLen = new DataView(frameHdr.buffer, frameHdr.byteOffset, 16).getUint32(12, false);
      if (ctLen < 16 || ctLen > 64 * 1024 * 1024) {
        throw new Error('Tamanho de bloco encriptado inválido.');
      }
      const frameLen = 16 + ctLen;
      if (totalLen < frameLen) return;

      const frame = consumeBytes(frameLen);
      const iv = frame.subarray(0, 12);
      const ct = frame.subarray(16, frameLen);

      const aad = new Uint8Array(4);
      new DataView(aad.buffer).setUint32(0, chunkIndex++, false);

      let plain;
      try {
        plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv, additionalData: aad },
          cryptoKey,
          ct
        );
      } catch {
        throw new Error('Falha ao descriptografar assets (chave incorreta ou arquivo corrompido).');
      }
      await onPlainChunk(new Uint8Array(plain));
    }
  };

  return {
    push: async (chunk) => {
      append(chunk);
      await drain();
    },
    finish: async () => {
      await drain();
      if (!headerParsed || totalLen !== 0) {
        throw new Error('Arquivo encriptado truncado ou incompleto.');
      }
    },
  };
}

function normalizeAssetPath(raw) {
  const s = String(raw || '');
  if (s.includes('\0')) return null;
  let p = s.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const parts = p.split('/').filter(Boolean);
  if (parts.some((seg) => seg === '..' || seg === '.')) return null;
  const idx = parts.findIndex((seg) => ALLOWED_ROOTS.has(seg));
  if (idx === -1) return null;
  const rel = parts.slice(idx).join('/');
  if (SKIP_EXTS.some((ext) => rel.endsWith(ext))) return null;
  return rel;
}

function assertSafeZipUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL inválida.');
  }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    throw new Error('Use apenas URLs HTTPS para o pacote .zip.');
  }
  return parsed.toString();
}

function guessMime(path) {
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.bmp')) return 'image/bmp';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.ogg')) return 'audio/ogg';
  if (path.endsWith('.mp3')) return 'audio/mpeg';
  if (path.endsWith('.m4a')) return 'audio/mp4';
  if (path.endsWith('.mp4')) return 'video/mp4';
  if (path.endsWith('.mpg') || path.endsWith('.mpeg')) return 'video/mpeg';
  if (path.endsWith('.ttf')) return 'font/ttf';
  return 'application/octet-stream';
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES);
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet(db, store, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db, store, key, val) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbClear(db, store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbCount(db, store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class AssetLoader {
  constructor() {
    this.db = null;
    this.mode = null; // 'fs' | 'idb'
    this.dirHandle = null;
    this.dirMap = new Map(); // normalizedPath -> FileSystemFileHandle (lazy)
    this.urlCache = new Map(); // normalizedPath -> objectURL
    this.maxCachedUrls = 120;
    this.localFiles = null; // Set<normalizedPath> for bundled offline APK
    this.audioExts = ['ogg', 'mp3', 'm4a'];
  }

  async init() {
    if (window.__SAYA_OFFLINE_APK__ === true) {
      this.mode = 'local';
      try {
        const res = await fetch('./asset-manifest.json', { cache: 'no-store' });
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            this.localFiles = new Set(list.map((p) => String(p).toLowerCase()));
          }
        }
      } catch {}
      return {
        ready: true,
        mode: 'local',
        needsReauth: false,
        fileCount: this.localFiles ? this.localFiles.size : 0,
        incomplete: false,
      };
    }
    this.db = await openDB();
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }

    const savedMode = await idbGet(this.db, STORE_META, 'mode');
    if (savedMode === 'fs') {
      const handle = await idbGet(this.db, STORE_META, 'dirHandle');
      if (handle) {
        this.dirHandle = handle;
        const perm = await handle.queryPermission?.({ mode: 'read' });
        if (perm === 'granted') {
          await this._indexDirectory(handle);
          this.mode = 'fs';
          return { ready: true, mode: 'fs', needsReauth: false, folderName: handle.name };
        }
        return { ready: false, mode: 'fs', needsReauth: true, folderName: handle.name };
      }
    }

    const fileCount = await idbCount(this.db, STORE_FILES);
    const dlState = await idbGet(this.db, STORE_META, 'downloadState');
    const expectedCount = Number(dlState?.totalCount || 0);
    const isMarkedComplete = dlState && dlState.status === 'complete' && expectedCount > 0;
    const countMatches = isMarkedComplete && fileCount >= expectedCount;

    if (fileCount > 0 && countMatches) {
      // Quick integrity check on essential startup files
      const sentinels = ['data/f05.png', 'data/f03.png', 'cg/menu/title_back01.png'];
      let allPresent = true;
      for (const s of sentinels) {
        const has = await idbGet(this.db, STORE_FILES, s);
        if (!has) { allPresent = false; break; }
      }
      if (allPresent) {
        this.mode = 'idb';
        return { ready: true, mode: 'idb', needsReauth: false, fileCount, incomplete: false };
      }
    }

    if (fileCount > 0 || dlState?.status === 'downloading') {
      // User closed mid-download or browser purged part of IndexedDB -> signal incomplete & wipe partial state
      await idbClear(this.db, STORE_FILES);
      await idbPut(this.db, STORE_META, 'downloadState', {
        status: 'incomplete',
        previousCount: fileCount,
        expectedCount,
        detectedAt: Date.now(),
      });
      return { ready: false, mode: null, needsReauth: false, fileCount: 0, incomplete: true, previousCount: fileCount, expectedCount };
    }

    return { ready: false, mode: null, needsReauth: false, fileCount: 0, incomplete: false };
  }

  supportsFolderPicker() {
    return typeof window.showDirectoryPicker === 'function';
  }

  async pickLocalFolder() {
    if (!this.supportsFolderPicker()) {
      throw new Error('Este navegador não suporta seleção direta de pasta. Use "Importar .zip".');
    }
    const handle = await window.showDirectoryPicker({ mode: 'read' });
    await this._indexDirectory(handle);
    this.dirHandle = handle;
    this.mode = 'fs';
    await idbPut(this.db, STORE_META, 'dirHandle', handle);
    await idbPut(this.db, STORE_META, 'mode', 'fs');
    return { mode: 'fs', count: this.dirMap.size, folderName: handle.name };
  }

  async reauthorizeFolder() {
    if (!this.dirHandle) {
      return this.pickLocalFolder();
    }
    const perm = await this.dirHandle.requestPermission({ mode: 'read' });
    if (perm !== 'granted') {
      throw new Error('Permissão da pasta não concedida.');
    }
    await this._indexDirectory(this.dirHandle);
    this.mode = 'fs';
    return { mode: 'fs', count: this.dirMap.size, folderName: this.dirHandle.name };
  }

  async _indexDirectory(rootHandle, prefix = '') {
    if (!prefix) this.dirMap.clear();
    for await (const [name, entry] of rootHandle.entries()) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'directory') {
        const low = name.toLowerCase();
        if (low === 'ost' || low === 'trailer') continue;
        await this._indexDirectory(entry, rel);
      } else {
        const norm = normalizeAssetPath(rel);
        if (norm) this.dirMap.set(norm, entry);
      }
    }
  }

  _createStreamExtractor(fflate, onProgress) {
    const MAX_FILES = 3000;
    const MAX_TOTAL_BYTES = 1536 * 1024 * 1024; // 1.5 GB
    const pendingWrites = [];
    const tasks = [];
    let saved = 0;
    let totalExtractedBytes = 0;
    let abortError = null;

    const flushBatch = async (force = false) => {
      if (!pendingWrites.length || (!force && pendingWrites.length < 20)) return;
      const batch = pendingWrites.splice(0, pendingWrites.length);
      await new Promise((resolve, reject) => {
        const tx = this.db.transaction(STORE_FILES, 'readwrite');
        const st = tx.objectStore(STORE_FILES);
        for (const [k, blob] of batch) st.put(blob, k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    };

    const unzipper = new fflate.Unzip((file) => {
      if (abortError || file.name.endsWith('/')) return;
      const norm = normalizeAssetPath(file.name);
      if (!norm) return;
      const chunks = [];
      tasks.push(
        new Promise((resolve, reject) => {
          file.ondata = (err, data, final) => {
            if (err) {
              abortError = err;
              return reject(err);
            }
            if (abortError) return resolve();
            if (data) {
              totalExtractedBytes += data.byteLength;
              if (totalExtractedBytes > MAX_TOTAL_BYTES) {
                abortError = new Error('Limite de tamanho descompactado excedido (proteção zip-bomb).');
                return reject(abortError);
              }
              chunks.push(data);
            }
            if (final) {
              const blob = new Blob(chunks, { type: guessMime(norm) });
              chunks.length = 0;
              pendingWrites.push([norm, blob]);
              saved++;
              if (saved > MAX_FILES) {
                abortError = new Error('Limite de quantidade de arquivos excedido (proteção zip-bomb).');
                return reject(abortError);
              }
              if (saved % 20 === 0) {
                onProgress({
                  phase: 'unzip',
                  done: saved,
                  total: 0,
                  message: `Descompactando e salvando: ${saved} arquivos...`,
                });
              }
              resolve();
            }
          };
          file.start();
        })
      );
    });
    unzipper.register(fflate.UnzipInflate);

    return {
      push: async (chunk, isFinal) => {
        if (abortError) throw abortError;
        unzipper.push(chunk, isFinal);
        await flushBatch(false);
      },
      finish: async () => {
        await Promise.all(tasks);
        if (abortError) throw abortError;
        await flushBatch(true);
        onProgress({
          phase: 'unzip',
          done: saved,
          total: saved,
          message: `Concluído: ${saved} arquivos salvos!`,
        });
        await idbPut(this.db, STORE_META, 'mode', 'idb');
        await idbPut(this.db, STORE_META, 'fileCount', saved);
        this.mode = 'idb';
        return { mode: 'idb', count: saved };
      },
    };
  }

  async importZipFile(file, onProgress = () => {}) {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const isEnc = hasBytesPrefix(head, ENC_MAGIC);
    const isZip = head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b;
    if (!isEnc && !isZip) {
      throw new Error('O arquivo selecionado não é um .zip ou .zip.enc válido.');
    }

    let cryptoKey = null;
    if (isEnc) {
      onProgress({ phase: 'decrypt', done: 0, total: 0, message: 'Obtendo chave de descriptografia...' });
      cryptoKey = await fetchAssetKey();
    }

    onProgress({ phase: 'unzip', done: 0, total: 0, message: 'Carregando extrator fflate...' });
    const fflate = await import(FFLATE_CDN);

    await idbPut(this.db, STORE_META, 'downloadState', {
      status: 'downloading',
      expectedBytes: file.size || 0,
      startedAt: Date.now(),
    });
    await idbClear(this.db, STORE_FILES);
    this.clearObjectUrls();

    const extractor = this._createStreamExtractor(fflate, onProgress);
    const decryptor = isEnc
      ? await createSayaDecryptStream(cryptoKey, (plain) => extractor.push(plain, false))
      : null;

    const reader = file.stream().getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (decryptor) await decryptor.finish();
        await extractor.push(new Uint8Array(0), true);
        break;
      }
      if (decryptor) {
        await decryptor.push(value);
      } else {
        await extractor.push(value, false);
      }
    }
    const result = await extractor.finish();
    const actualCount = await idbCount(this.db, STORE_FILES);
    const savedCount = (typeof result === 'object' && result !== null) ? Number(result.count || actualCount) : Number(result || actualCount);
    if (actualCount <= 0 || (savedCount > 0 && actualCount < savedCount)) {
      throw new Error('Alguns arquivos do .zip não puderam ser salvos no armazenamento local.');
    }
    await idbPut(this.db, STORE_META, 'downloadState', {
      status: 'complete',
      totalCount: actualCount,
      totalBytes: file.size || 0,
      completedAt: Date.now(),
    });
    return result;
  }

  async downloadAndImportZip(url, onProgress = () => {}, opts = {}) {
    if (!url) throw new Error('Nenhuma URL de assets configurada.');
    const useProxy = Boolean(opts.useProxy || String(url).includes('github.com/'));
    const fetchUrl = useProxy ? '/api/assets' : assertSafeZipUrl(url);

    onProgress({ phase: 'download', done: 0, total: 0, message: useProxy ? 'Conectando ao servidor...' : 'Conectando à CDN...' });

    const res = await fetch(fetchUrl, useProxy ? { cache: 'no-store' } : { mode: 'cors' });
    if (!res.ok) {
      throw new Error(`Falha ao baixar assets (HTTP ${res.status}). Verifique a Release e o KV SAYA_KV.`);
    }

    const totalBytes = Number(res.headers.get('content-length') || 0);
    const fflate = await import(FFLATE_CDN);
    const reader = res.body.getReader();
    const extractor = this._createStreamExtractor(fflate, onProgress);

    let loaded = 0;
    let firstBytes = new Uint8Array(0);
    let modeChecked = false;
    let decryptor = null;

    try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (decryptor) await decryptor.finish();
        await extractor.push(new Uint8Array(0), true);
        break;
      }

      loaded += value.byteLength;
      onProgress({
        phase: 'download',
        done: loaded,
        total: totalBytes,
        message: totalBytes
          ? `Baixando e extraindo: ${(loaded / 1048576).toFixed(1)} / ${(totalBytes / 1048576).toFixed(1)} MB`
          : `Baixando e extraindo: ${(loaded / 1048576).toFixed(1)} MB`,
      });

      if (!modeChecked) {
        const merged = new Uint8Array(firstBytes.byteLength + value.byteLength);
        merged.set(firstBytes, 0);
        merged.set(value, firstBytes.byteLength);
        firstBytes = merged;
        if (firstBytes.byteLength < 8) continue;

        modeChecked = true;
        const isEnc = hasBytesPrefix(firstBytes, ENC_MAGIC);
        const isZip = firstBytes[0] === 0x50 && firstBytes[1] === 0x4b;
        if (!isEnc && !isZip) {
          throw new Error('O servidor não retornou um pacote .zip ou .zip.enc válido.');
        }

        let cryptoKey = null;
        if (isEnc) {
          onProgress({ phase: 'decrypt', done: loaded, total: totalBytes, message: 'Desbloqueando pacote encriptado...' });
          cryptoKey = await fetchAssetKey();
        }

        await idbPut(this.db, STORE_META, 'downloadState', {
          status: 'downloading',
          expectedBytes: totalBytes || 0,
          startedAt: Date.now(),
        });
        await idbClear(this.db, STORE_FILES);
        this.clearObjectUrls();

        if (isEnc) {
          decryptor = await createSayaDecryptStream(cryptoKey, (plain) => extractor.push(plain, false));
          await decryptor.push(firstBytes);
        } else {
          await extractor.push(firstBytes, false);
        }
        firstBytes = new Uint8Array(0);
        continue;
      }

      if (decryptor) {
        await decryptor.push(value);
      } else {
        await extractor.push(value, false);
      }
    }

    } catch (err) {
      try { await reader.cancel(); } catch {}
      throw err;
    }

    if (!modeChecked) {
      throw new Error('Download vazio ou interrompido.');
    }

    if (totalBytes > 0 && loaded < totalBytes) {
      await idbPut(this.db, STORE_META, 'downloadState', {
        status: 'incomplete',
        loadedBytes: loaded,
        expectedBytes: totalBytes,
        detectedAt: Date.now(),
      });
      throw new Error('Download interrompido antes do fim. Tente novamente.');
    }

    const result = await extractor.finish();
    const actualCount = await idbCount(this.db, STORE_FILES);
    const savedCount = (typeof result === 'object' && result !== null) ? Number(result.count || actualCount) : Number(result || actualCount);
    if (actualCount <= 0 || (savedCount > 0 && actualCount < savedCount)) {
      throw new Error('Alguns arquivos não puderam ser salvos no armazenamento local.');
    }
    await idbPut(this.db, STORE_META, 'downloadState', {
      status: 'complete',
      totalCount: actualCount,
      totalBytes: loaded,
      completedAt: Date.now(),
    });
    return result;
  }

  async clearAll() {
    this.clearObjectUrls();
    this.dirHandle = null;
    this.dirMap.clear();
    this.mode = null;
    await idbClear(this.db, STORE_FILES);
    await idbClear(this.db, STORE_META);
  }

  clearObjectUrls() {
    for (const u of this.urlCache.values()) {
      URL.revokeObjectURL(u);
    }
    this.urlCache.clear();
  }

  _candidatePaths(rawPath) {
    const norm = normalizeAssetPath(rawPath) || String(rawPath).replace(/\\/g, '/').toLowerCase();
    const out = [norm];
    if (norm.endsWith('.ogg')) {
      const base = norm.slice(0, -4);
      out.push(`${base}.mp3`, `${base}.m4a`);
    } else if (norm.endsWith('.mp3')) {
      const base = norm.slice(0, -4);
      out.push(`${base}.ogg`, `${base}.m4a`);
    } else if (norm.endsWith('.m4a')) {
      const base = norm.slice(0, -4);
      out.push(`${base}.ogg`, `${base}.mp3`);
    }
    return out;
  }

  async getUrl(rawPath) {
    const candidates = this._candidatePaths(rawPath);
    if (this.mode === 'local') {
      for (const key of candidates) {
        if (this.localFiles && this.localFiles.has(key)) {
          return `./game-assets/${key}`;
        }
      }
      if (candidates.length && !this.localFiles) {
        return `./game-assets/${candidates[0]}`;
      }
      return null;
    }
    for (const key of candidates) {
      if (this.urlCache.has(key)) return this.urlCache.get(key);

      let blob = null;
      if (this.mode === 'fs') {
        const handle = this.dirMap.get(key);
        if (handle) {
          blob = await handle.getFile();
        }
      } else if (this.mode === 'idb') {
        blob = await idbGet(this.db, STORE_FILES, key);
      }

      if (blob) {
        if (this.urlCache.size >= this.maxCachedUrls) {
          const firstKey = this.urlCache.keys().next().value;
          URL.revokeObjectURL(this.urlCache.get(firstKey));
          this.urlCache.delete(firstKey);
        }
        const url = URL.createObjectURL(blob);
        this.urlCache.set(key, url);
        return url;
      }
    }
    return null;
  }
}

export async function loadRuntimeConfig() {
  if (window.__SAYA_OFFLINE_APK__ === true) {
    return { zipUrl: '', apkUrl: '', title: 'Saya no Uta', offline: true, isLocalOverride: false };
  }
  let fileCfg = { zipUrl: '', title: 'Saya no Uta' };
  try {
    const kvRes = await fetch('/api/config', { cache: 'no-store' });
    if (kvRes.ok) {
      const kvData = await kvRes.json();
      if (kvData && kvData.zipUrl) {
        fileCfg = {
          ...fileCfg,
          zipUrl: kvData.zipUrl,
          encrypted: Boolean(kvData.encrypted),
          hasAssetKey: Boolean(kvData.hasAssetKey),
          useProxy: Boolean(kvData.useProxy),
          source: 'kv',
        };
      }
    }
  } catch {}
  if (!fileCfg.zipUrl) {
    try {
      const res = await fetch('/config.json', { cache: 'no-store' });
      if (res.ok) fileCfg = { ...fileCfg, ...(await res.json()) };
    } catch {}
  }
  try {
    const localOverride = localStorage.getItem('saya_admin_zip_url');
    if (localOverride && localOverride.trim()) {
      return { ...fileCfg, zipUrl: localOverride.trim(), isLocalOverride: true };
    }
  } catch {}
  return { ...fileCfg, isLocalOverride: false };
}

/**
 * Fetches and extracts the tiny startup pack (/api/boot from Cloudflare KV)
 * purely in memory so warnings, logos, and title art appear immediately
 * before downloading the main encrypted asset archive.
 */
export async function loadBootPack() {
  const map = new Map();
  if (window.__SAYA_OFFLINE_APK__ === true) return map;
  try {
    const res = await fetch('/api/boot', { cache: 'no-cache' });
    if (!res.ok) return map;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.byteLength) return map;
    const fflate = await import(FFLATE_CDN);
    const files = fflate.unzipSync(buf);
    for (const [rawName, data] of Object.entries(files)) {
      if (!data || !data.byteLength) continue;
      const norm = normalizeAssetPath(rawName);
      if (!norm) continue;
      const type = mimeFromPath(norm);
      const blob = new Blob([data], { type });
      map.set(norm, URL.createObjectURL(blob));
    }
  } catch {
    // Silent fallback: UI still shows warnings and /wallpaper.jpg
  }
  return map;
}

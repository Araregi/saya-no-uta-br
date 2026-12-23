# saya-no-uta-br

Reescrita do runtime de *Saya no Uta* (originalmente em Ponscripter / NScripter) para rodar no navegador e em Android via Capacitor.

Não inclui nenhum asset original do jogo (CGs, sprites, áudio, vídeo ou scripts `.utf`). Você precisa da sua própria cópia para gerar o `story.json` e o pacote de recursos.

## O que está implementado

- Parser e compilador de scripts (`00.utf` + `01.utf`) para JSON (`build.py`), preservando labels, condicionais, variáveis globais/locais, escolhas, áudio em canais separados (BGM, SFX, voz), vídeos e créditos.
- Player estático em vanilla HTML/CSS/JS (`dist/`), sem framework pesado:
  - Carregamento sob demanda via `File System Access API` (Chromium desktop), importação de `.zip` para `IndexedDB` ou assets empacotados localmente no APK offline.
  - Saves em 30 slots + autosave/quicksave em `localStorage`, backlog, modo auto/skip, galeria de CG e trilha sonora.
  - Filtro de imagens (`gro`), ajuste de escala de fonte e controles de volume independentes.
  - Renderização de texto proporcional à base `800×600` do Ponscripter, com seleção liberada apenas no `#text-content`.
- Wrapper Android com **Capacitor** (`.github/workflows/`), travado em paisagem (`sensorLandscape`) e tela cheia imersiva, com pause de timers/WebView em background.
- Endpoints Cloudflare Pages Functions (`functions/api/`) para configuração de runtime e proxy de releases.

## Estrutura

```
dist/                Player web (HTML, CSS, JS, service worker)
functions/api/       Endpoints para Cloudflare Pages
build.py             Conversor .utf -> story.json e empacotador de assets
build.bat            Script auxiliar para build/deploy no Windows
capacitor.config.json
.github/workflows/   Builds Android (online e offline) via Actions
```

## Requisitos

- Python 3 (para rodar `build.py`; `ffmpeg` opcional para converter `.ogg`/`.mpg` em `.mp3`/`.mp4`).
- Node.js 20 e Java 21 apenas se for gerar o projeto Android/Capacitor localmente.
- Navegador moderno com suporte a `IndexedDB`, `Web Crypto API` e `HTMLMediaElement`.

## Build rápido

```sh
python3 build.py --game-dir "/caminho/para/o/jogo" --zip-out saya-assets.zip
```

Para servir localmente, aponte qualquer servidor estático para `dist/`. O `dist/sw.js` faz cache apenas do shell da aplicação; os assets ficam fora do cache do service worker.

## Notas

- No modo APK offline, o bundle não inclui `/admin` nem `sw.js`, e a permissão `android.permission.INTERNET` é removida do `AndroidManifest.xml`.
- O foco de teste foi Chromium (desktop) e Android WebView. Safari/iOS pode ter restrições de autoplay e codecs `.ogg`.

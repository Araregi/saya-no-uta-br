# Saya no Uta BR

Port em **português (PT-BR)** da tradução feita pela **Zero Force Translations** de *Saya no Uta*, feito por **Araregi**, reescrevendo o runtime original (Ponscripter / NScripter) para rodar em:

- **Android (APK):** via Capacitor, com versões online e offline (Completa e Lite).
- **Desktop (no navegador / PWA):** player estático em HTML/CSS/JS, instalado como aplicativo no PC para jogar offline.

> **Onde estão os APKs?**  
> Os builds de Android são gerados pelo **GitHub Actions** (na aba **Actions** do repositório) e publicados nas **Releases** (`apk-offline`, `apk-offline-lite` e `apk-latest`).

Este projeto **não é uma cópia 100% idêntica ao executável original**: embora mantenha a história, os scripts, o áudio e a estética fiel à tradução, diversas telas (incluindo a tela inicial, menus, modais, configurações e transições) receberam ajustes e melhorias de design e adaptação para telas modernas e mobile.

## O que está implementado

- **Compilador de scripts (`build.py`):** converte `00.utf` + `01.utf` da tradução da Zero Force Translations para `story.json`, preservando labels, condicionais, variáveis, escolhas, áudio em canais separados (BGM, SFX, voz), vídeos, créditos e pontos de loop `.sfl`.
- **Player Web / PWA (`dist/`):** vanilla HTML/CSS/JS, sem framework pesado:
  - No PC, roda como PWA instalável; os recursos podem ser carregados via `File System Access API` (Chromium) ou importados via `.zip` para `IndexedDB`.
  - Saves em 30 slots + autosave/quicksave em `localStorage`, backlog, modo auto/skip, galeria de CG e trilha sonora.
  - Filtro de imagens grotescas (`%gro`), escala de fonte, ajuste de entrelinhas e volumes independentes.
  - Renderização proporcional à base `800×600` do Ponscripter, com seleção liberada apenas no `#text-content`.
- **Android / APK (Capacitor + GitHub Actions):** travado em paisagem (`sensorLandscape`) e tela cheia imersiva, com pause de animações e áudio em background.
- **Cloudflare Pages Functions (`functions/api/`):** configuração de runtime e proxy das Releases dos APKs.

## Estrutura

```text
dist/                Player web / PWA (HTML, CSS, JS, service worker)
functions/api/       Endpoints para Cloudflare Pages
build.py             Conversor .utf -> story.json e empacotador de assets
build.bat            Script auxiliar para build/deploy no Windows
capacitor.config.json
.github/workflows/   Builds dos APKs Android (online e offline) via Actions
```

## Requisitos

- Python 3 (para rodar `build.py`; `ffmpeg` opcional para converter `.ogg`/`.mpg` em `.mp3`/`.mp4`).
- Node.js 20 e Java 21 apenas se for gerar o projeto Android/Capacitor localmente.
- Navegador moderno com suporte a `IndexedDB`, `Web Crypto API` e `HTMLMediaElement`.

## Build rápido

```sh
python3 build.py --game-dir "/caminho/para/o/jogo" --zip-out saya-assets.zip
```

Para testar localmente, sirva a pasta `dist/` em qualquer servidor estático. O `dist/sw.js` faz cache apenas do shell da aplicação — os assets do jogo ficam fora do cache do service worker.

## Créditos e notas

- **Tradução PT-BR:** Zero Force Translations. Este projeto porta o runtime da tradução para web e Android; além das melhorias de interface feitas aqui, eventuais diferenças de texto ou assets em relação a outras versões do jogo vêm da build original traduzida.
- **Port Web e Android:** Araregi.
- Nos APKs offline, o bundle não inclui `/admin` nem `sw.js`, e a permissão `android.permission.INTERNET` é removida do `AndroidManifest.xml`.
- O foco de teste é **Chromium (desktop)** e **Android WebView**. Safari/iOS pode ter restrições de autoplay e de codecs `.ogg`.

## Isenção de responsabilidade

Projeto independente feito por fãs, **sem fins lucrativos** e sem afiliação com a Nitroplus, JAST USA ou demais detentores dos direitos de *Saya no Uta*.

- Todos os direitos da obra original pertencem aos seus respectivos criadores e publicadores.
- A tradução em português pertence à **Zero Force Translations**.
- O software é fornecido "como está" (*as is*), sem garantias de compatibilidade ou funcionamento em todos os dispositivos.
- Caso algum detentor de direitos solicite a remoção ou alteração, o conteúdo será removido prontamente.

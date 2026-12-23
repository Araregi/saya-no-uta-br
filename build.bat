@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"

echo ==================================================
echo   Saya no Uta - Build + Encrypt + Deploy Automatico
echo   Projeto: saya-no-uta-br
echo ==================================================
echo.

set "PYTHON_CMD="
where python >nul 2>nul && set "PYTHON_CMD=python"
if not defined PYTHON_CMD where py >nul 2>nul && set "PYTHON_CMD=py -3"
if not defined PYTHON_CMD (
    echo [ERRO] Python 3 nao encontrado no PATH.
    echo Instale em https://www.python.org/downloads/
    goto :fail
)

set "GAME_DIR=%~1"
if defined GAME_DIR goto :check_game_dir
if exist "00.utf" (
    set "GAME_DIR=%CD%"
    goto :check_game_dir
)
echo Arraste a pasta do jogo ^(onde fica 00.utf e o .exe^) para esta janela e pressione Enter:
set /p "GAME_DIR=> "

:check_game_dir
set "GAME_DIR=%GAME_DIR:"=%"
if not exist "%GAME_DIR%\00.utf" (
    echo.
    echo [ERRO] Nao encontrei "00.utf" em: %GAME_DIR%
    goto :fail
)

echo.
set "GIT_ORIGIN="
for /f "delims=" %%R in ('git remote get-url origin 2^>nul') do set "GIT_ORIGIN=%%R"
if defined GIT_ORIGIN echo [INFO] Remote Git detectado: %GIT_ORIGIN%

set "GH_REPO="
set /p "GH_REPO=Repositorio GitHub (ex: usuario/saya-no-uta-br, vazio para pular): "
set "GH_TAG=assets-v1"
set "ASSET_URL="
if not defined GH_REPO goto :after_gh_prompt

set /p "GH_TAG=Tag da Release (Enter para assets-v1): "
if not defined GH_TAG set "GH_TAG=assets-v1"
set "ASSET_URL=https://github.com/%GH_REPO%/releases/download/%GH_TAG%/saya-assets.zip.enc"
echo [INFO] URL automatica: %ASSET_URL%

:after_gh_prompt
set "CONV_ARGS="
where ffmpeg >nul 2>nul
if errorlevel 1 (
    echo [AVISO] ffmpeg nao encontrado; mantendo .ogg e .mpg originais.
    goto :after_ffmpeg
)
set "CONV_CHOICE="
set /p "CONV_CHOICE=ffmpeg detectado! Converter audio p/ MP3 e video p/ MP4? [S/n]: "
if /i not "%CONV_CHOICE%"=="n" set "CONV_ARGS=--convert-audio mp3 --convert-video"

:after_ffmpeg
set "ASSET_URL_ARG="
if defined ASSET_URL set "ASSET_URL_ARG=--asset-url "%ASSET_URL%""

echo.
set "SKIP_ZIP="
if exist "%~dp0saya-assets.zip.enc" (
    set /p "SKIP_ZIP=saya-assets.zip.enc ja existe. Pular recriacao/encriptacao? [S/n]: "
)
if /i "%SKIP_ZIP%"=="n" set "SKIP_ZIP="

if defined SKIP_ZIP goto :step_script_only

echo [1/4] Garantindo biblioteca 'cryptography'...
%PYTHON_CMD% -c "import cryptography" >nul 2>nul
if errorlevel 1 %PYTHON_CMD% -m pip install --quiet cryptography

echo [1/4] Convertendo roteiro, empacotando, encriptando e minificando...
%PYTHON_CMD% "%~dp0build.py" --game-dir "%GAME_DIR%" --dist-dir "%~dp0dist" --zip-out "%~dp0saya-assets.zip" --boot-out "%~dp0saya-boot.zip" --encrypt --enc-out "%~dp0saya-assets.zip.enc" --key-out "%~dp0saya-asset.key" %CONV_ARGS% %ASSET_URL_ARG% --minify --minify-out "%~dp0dist-min"
if errorlevel 1 (
    echo [ERRO] Falha no build.py.
    goto :fail
)
goto :step_github

:step_script_only
echo [1/4] Atualizando story.json, config.json e dist-min...
%PYTHON_CMD% "%~dp0build.py" --game-dir "%GAME_DIR%" --dist-dir "%~dp0dist" --script-only --boot-out "%~dp0saya-boot.zip" %CONV_ARGS% %ASSET_URL_ARG% --minify --minify-out "%~dp0dist-min"
if errorlevel 1 (
    echo [ERRO] Falha ao atualizar roteiro/config.
    goto :fail
)

:step_github
echo.
if not defined GH_REPO goto :step_cf

where gh >nul 2>nul
if errorlevel 1 (
    echo [INFO] CLI 'gh' nao encontrado. Instale com: winget install GitHub.cli
    echo        Ou crie o repo '%GH_REPO%' manualmente e suba saya-assets.zip.enc na Release '%GH_TAG%'.
    goto :step_cf
)

echo [2/4] Verificando repositorio GitHub '%GH_REPO%'...
gh repo view "%GH_REPO%" >nul 2>nul
if not errorlevel 1 (
    echo [OK] Repositorio '%GH_REPO%' ja existe.
    goto :step_git_push
)

if /i "%GH_REPO%"=="Araregi/saya-no-uta-br" (
    gh repo view "Araregi/saya-no-uta-web" >nul 2>nul
    if not errorlevel 1 (
        echo [INFO] Renomeando repositorio existente 'Araregi/saya-no-uta-web' para 'saya-no-uta-br'...
        gh repo rename saya-no-uta-br --repo "Araregi/saya-no-uta-web" --yes
        if not errorlevel 1 (
            echo [OK] Repositorio renomeado mantendo Releases, tags e secrets!
            goto :step_git_push
        )
        echo [AVISO] Nao foi possivel renomear automaticamente.
    )
)

echo [INFO] Repositorio '%GH_REPO%' nao encontrado. Criando como publico...
gh repo create "%GH_REPO%" --public --description "Saya no Uta BR"
if errorlevel 1 (
    echo [ERRO] Falha ao criar repositorio. Rode: gh auth login
    goto :fail
)
echo [OK] Repositorio '%GH_REPO%' criado!

:step_git_push
where git >nul 2>nul
if errorlevel 1 goto :step_gh_release

set "DO_PUSH="
set /p "DO_PUSH=Enviar codigo do site para o repositorio GitHub agora? [s/N]: "
if /i not "%DO_PUSH%"=="s" goto :step_gh_release

if not exist ".git" git init -b main
git remote get-url origin >nul 2>nul
if errorlevel 1 (
    git remote add origin "https://github.com/%GH_REPO%.git"
) else (
    git remote set-url origin "https://github.com/%GH_REPO%.git"
)
git add .
git commit -m "build: update saya-no-uta-br"
if errorlevel 1 echo [AVISO] git commit nao gerou novo commit (verifique user.name/user.email ou se nao ha mudancas).
git push -u origin HEAD

:step_gh_release
set "REMOTE_HAS_ENC="
%PYTHON_CMD% -c "import json, subprocess, sys; r = subprocess.run(['gh','release','view',sys.argv[1],'--repo',sys.argv[2],'--json','assets'], capture_output=True, text=True); names = [a.get('name','').lower() for a in (json.loads(r.stdout).get('assets',[]) if r.returncode==0 and r.stdout.strip() else [])]; sys.exit(0 if 'saya-assets.zip.enc' in names else 1)" "%GH_TAG%" "%GH_REPO%" >nul 2>nul && set "REMOTE_HAS_ENC=1"
set "DO_GH="
if defined REMOTE_HAS_ENC (
    echo [OK] saya-assets.zip.enc ja esta na GitHub Release '%GH_TAG%'.
    set /p "DO_GH=[2/4] Reenviar e sobrescrever mesmo assim? [s/N]: "
) else (
    echo [INFO] saya-assets.zip.enc ainda nao esta na GitHub Release '%GH_TAG%'.
    set /p "DO_GH=[2/4] Enviar saya-assets.zip.enc para GitHub Release '%GH_TAG%' agora? [S/n]: "
)
if defined REMOTE_HAS_ENC if /i not "%DO_GH%"=="s" goto :step_apk_offline
if not defined REMOTE_HAS_ENC if /i "%DO_GH%"=="n" goto :step_apk_offline

if not exist "%~dp0saya-assets.zip.enc" (
    echo [AVISO] saya-assets.zip.enc nao encontrado; pulando upload da Release.
    goto :step_apk_offline
)

gh release view "%GH_TAG%" --repo "%GH_REPO%" >nul 2>nul
if errorlevel 1 (
    gh release create "%GH_TAG%" "%~dp0saya-assets.zip.enc" --repo "%GH_REPO%" --title "Saya Assets %GH_TAG%" --notes "Encrypted asset bundle."
) else (
    gh release upload "%GH_TAG%" "%~dp0saya-assets.zip.enc" --repo "%GH_REPO%" --clobber
)
if errorlevel 1 (
    echo [AVISO] Falha ao enviar Release para o GitHub. Verifique gh auth login.
)

:step_apk_offline
if not defined GH_REPO goto :step_cf
where gh >nul 2>nul
if errorlevel 1 goto :step_cf
if not exist "%~dp0saya-asset.key" goto :step_cf

echo.
set "DO_APK_OFFLINE="
set /p "DO_APK_OFFLINE=[2.5/4] Configurar SAYA_ASSET_KEY e disparar APK Offline no GitHub agora? [s/N]: "
if /i not "%DO_APK_OFFLINE%"=="s" goto :step_cf

echo [INFO] Enviando SAYA_ASSET_KEY para GitHub Secrets...
%PYTHON_CMD% -c "import subprocess, sys; from pathlib import Path; k = Path(sys.argv[1]).read_text(encoding='utf-8-sig').strip(); r = subprocess.run(['gh','secret','set','SAYA_ASSET_KEY','--repo',sys.argv[2]], input=k, text=True); sys.exit(r.returncode)" "%~dp0saya-asset.key" "%GH_REPO%"
if errorlevel 1 (
    echo [AVISO] Falha ao configurar SAYA_ASSET_KEY. Verifique 'gh auth login'.
    goto :step_cf
)
echo [OK] SAYA_ASSET_KEY configurada com seguranca no GitHub Secrets!

echo [INFO] Verificando keystore fixa no GitHub Secrets...
%PYTHON_CMD% -c "import json, subprocess, sys; repo=sys.argv[1]; r=subprocess.run(['gh','secret','list','--repo',repo,'--json','name'], capture_output=True, text=True); sys.exit(20) if r.returncode!=0 else None; names={x['name'] for x in json.loads(r.stdout or '[]')}; sys.exit(0 if 'ANDROID_KEYSTORE_B64' in names else 10)" "%GH_REPO%"
set "KS_STATUS=%ERRORLEVEL%"
if "%KS_STATUS%"=="20" (
    echo [AVISO] Nao foi possivel consultar GitHub Secrets - pulei alteracao da keystore para nao sobrescrever a existente.
) else if "%KS_STATUS%"=="10" (
    where keytool >nul 2>nul
    if errorlevel 1 (
        echo [AVISO] keytool nao encontrado - pulei criacao da keystore fixa. Instale JDK: winget install EclipseAdoptium.Temurin.21.JDK
    ) else (
        echo [INFO] Gerando keystore fixa e enviando para GitHub Secrets...
        %PYTHON_CMD% -c "import base64, secrets, subprocess, sys; from pathlib import Path; repo=sys.argv[1]; root=Path(sys.argv[2]); ks=root/'saya-signing.keystore'; pwf=root/'saya-signing.pass'; pw=pwf.read_text(encoding='utf-8').strip() if pwf.is_file() else secrets.token_urlsafe(18); pwf.write_text(pw, encoding='utf-8'); (ks.is_file() or subprocess.run(['keytool','-genkeypair','-noprompt','-keystore',str(ks),'-alias','saya','-keyalg','RSA','-keysize','2048','-validity','10000','-storepass',pw,'-keypass',pw,'-dname','CN=SayaNoUta'], check=True)); b64=base64.b64encode(ks.read_bytes()).decode('ascii'); [subprocess.run(['gh','secret','set',k,'--repo',repo], input=v, text=True, check=True) for k,v in [('ANDROID_KEYSTORE_B64',b64),('ANDROID_KEYSTORE_PASS',pw),('ANDROID_KEY_ALIAS','saya')]]; print('[OK] Keystore fixa configurada nos GitHub Secrets!')" "%GH_REPO%" "%~dp0."
        if errorlevel 1 (
            echo [AVISO] Falha ao configurar keystore fixa. Verifique keytool e gh auth login.
        )
    )
) else if "%KS_STATUS%"=="0" (
    echo [OK] Keystore fixa ja existe no GitHub Secrets.
) else (
    echo [AVISO] Falha inesperada ao verificar keystore fixa ^(codigo %KS_STATUS%^).
)

echo [INFO] Disparando workflow build-apk-offline.yml...
gh workflow run build-apk-offline.yml --repo "%GH_REPO%" -f asset_tag="%GH_TAG%"
if errorlevel 1 (
    echo [AVISO] Falha ao disparar workflow - confirme se fez git push do .github/workflows/build-apk-offline.yml.
) else (
    echo [OK] Build do APK Offline Completo iniciada! Acompanhe em: https://github.com/%GH_REPO%/actions
)

echo [INFO] Disparando workflow build-apk-offline-lite.yml...
gh workflow run build-apk-offline-lite.yml --repo "%GH_REPO%" -f asset_tag="%GH_TAG%"
if errorlevel 1 (
    echo [AVISO] Falha ao disparar workflow Lite - confirme se fez git push do .github/workflows/build-apk-offline-lite.yml.
) else (
    echo [OK] Build do APK Offline Lite iniciada! Acompanhe em: https://github.com/%GH_REPO%/actions
)

:step_cf
echo.
where npx >nul 2>nul
if errorlevel 1 (
    echo [INFO] Node.js/npx nao encontrado. Faca deploy da pasta dist-min\ no Cloudflare Pages.
    goto :done
)

echo [3/4] Configurando Cloudflare e fazendo deploy...
set "CF_ARGS=--key-file "%~dp0saya-asset.key" --boot-zip "%~dp0saya-boot.zip""
if defined ASSET_URL set "CF_ARGS=%CF_ARGS% --zip-url "%ASSET_URL%""
%PYTHON_CMD% "%~dp0setup_cf.py" %CF_ARGS%
if errorlevel 1 (
    echo [ERRO] Falha na etapa da Cloudflare.
    goto :fail
)

:done
echo.
echo ==================================================
echo   Tudo pronto!
echo   Site:  https://saya-no-uta-br.pages.dev
echo   Admin: https://saya-no-uta-br.pages.dev/admin
if defined ASSET_URL echo   Asset: %ASSET_URL%
echo   ATENCAO: Nunca suba saya-asset.key no Git!
echo ==================================================
echo.
pause
exit /b 0

:fail
echo.
echo [ERRO] A build parou devido ao erro acima.
pause
exit /b 1

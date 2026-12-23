#!/usr/bin/env python3
"""
Automates Cloudflare Pages + KV setup for Saya no Uta Web Port:
  - Always targets project name: saya-no-uta-br
  - Finds or creates KV namespace: SAYA_KV
  - Writes wrangler.toml with SAYA_KV binding
  - Checks if admin_password_hash already exists in SAYA_KV (prompts only if missing)
  - Optionally uploads zip_url and asset_key_hex to SAYA_KV automatically
  - Deploys dist/ (+ functions/) to Cloudflare Pages
"""

from __future__ import annotations

import argparse
import getpass
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

PROJECT_NAME = "saya-no-uta-br"
KV_TITLE = "SAYA_KV"
ROOT = Path(__file__).resolve().parent


def run_wrangler(args: list[str], check: bool = True, capture: bool = True) -> subprocess.CompletedProcess:
    cmd = ["npx", "--yes", "wrangler", *args]
    return subprocess.run(
        cmd,
        cwd=str(ROOT),
        text=True,
        encoding="utf-8",
        errors="replace",
        capture_output=capture,
        shell=(sys.platform == "win32"),
        check=check,
    )


def ensure_kv_namespace() -> str:
    print(f"[CF] Verificando KV namespace '{KV_TITLE}'...")
    res = run_wrangler(["kv", "namespace", "list"], check=False, capture=True)
    if res.returncode == 0 and res.stdout.strip():
        try:
            items = json.loads(res.stdout)
            for item in items:
                title = str(item.get("title", ""))
                if title == KV_TITLE or title.endswith(f"-{KV_TITLE}"):
                    kv_id = item.get("id", "")
                    if kv_id:
                        print(f"[OK] KV namespace '{KV_TITLE}' encontrado ({kv_id}).")
                        return kv_id
        except json.JSONDecodeError:
            pass

    print(f"[CF] Criando KV namespace '{KV_TITLE}'...")
    create = run_wrangler(["kv", "namespace", "create", KV_TITLE], check=True, capture=True)
    out = (create.stdout or "") + "\n" + (create.stderr or "")
    m = re.search(r'id\s*=\s*"([a-f0-9]{32})"', out, re.I)
    if not m:
        m = re.search(r"\b([a-f0-9]{32})\b", out, re.I)
    if not m:
        print(out)
        raise RuntimeError(f"Não foi possível obter o ID do KV '{KV_TITLE}'.")
    kv_id = m.group(1)
    print(f"[OK] KV namespace '{KV_TITLE}' criado ({kv_id}).")
    return kv_id


def write_wrangler_toml(kv_id: str) -> None:
    toml = (
        f'name = "{PROJECT_NAME}"\n'
        f'pages_build_output_dir = "dist"\n'
        f'compatibility_date = "2024-12-01"\n\n'
        f'[[kv_namespaces]]\n'
        f'binding = "{KV_TITLE}"\n'
        f'id = "{kv_id}"\n'
    )
    (ROOT / "wrangler.toml").write_text(toml, encoding="utf-8")
    print("[OK] wrangler.toml atualizado com binding SAYA_KV.")


def kv_has_admin_password(kv_id: str) -> bool:
    res = run_wrangler(
        ["kv", "key", "get", "admin_password_hash", f"--namespace-id={kv_id}", "--remote"],
        check=False,
        capture=True,
    )
    if res.returncode == 0 and (res.stdout or "").strip():
        return True
    return False


def ensure_admin_password(kv_id: str) -> None:
    print("[CF] Verificando se já existe senha de admin no KV...")
    if kv_has_admin_password(kv_id):
        print("[OK] Senha de admin já existe no KV SAYA_KV (mantida).")
        return

    print("\nNenhuma senha de admin configurada ainda para o /admin.")
    while True:
        pwd = getpass.getpass("Crie a senha de admin (não aparece ao digitar): ").strip()
        if len(pwd) < 6:
            print("A senha precisa ter pelo menos 6 caracteres.")
            continue
        confirm = getpass.getpass("Confirme a senha de admin: ").strip()
        if pwd != confirm:
            print("As senhas não coincidem. Tente novamente.")
            continue
        break

    pwd_hash = hashlib.sha256(pwd.encode("utf-8")).hexdigest()
    run_wrangler(
        ["kv", "key", "put", "admin_password_hash", pwd_hash, f"--namespace-id={kv_id}", "--remote"],
        check=True,
        capture=True,
    )
    print("[OK] Hash SHA-256 da senha salvo em SAYA_KV (admin_password_hash).")


def sync_boot_zip_to_kv(kv_id: str, boot_zip: Path) -> None:
    if not boot_zip or not boot_zip.is_file():
        return
    size_bytes = boot_zip.stat().st_size
    if size_bytes == 0 or size_bytes > 24 * 1024 * 1024:
        print(f"[AVISO] {boot_zip.name} ({size_bytes/1024/1024:.1f} MB) ignorado para KV (limite ~25 MB).")
        return
    print(f"[CF] Enviando {boot_zip.name} ({size_bytes/1024:.1f} KB) para KV SAYA_KV (chave boot_zip)...")
    res = run_wrangler(
        ["kv", "key", "put", "boot_zip", f"--path={boot_zip}", f"--namespace-id={kv_id}", "--remote"],
        check=False,
        capture=True,
    )
    if res.returncode == 0:
        print("[OK] boot_zip atualizado em SAYA_KV (avisos e logos carregam instantaneamente!).")
    else:
        print(f"[AVISO] Nao foi possivel subir boot_zip no KV: {(res.stderr or res.stdout or '').strip()[:160]}")


def sync_asset_config_to_kv(kv_id: str, zip_url: str, key_file: Path) -> None:
    if zip_url:
        print(f"[CF] Salvando zip_url no KV: {zip_url}")
        run_wrangler(
            ["kv", "key", "put", "zip_url", zip_url, f"--namespace-id={kv_id}", "--remote"],
            check=True,
            capture=True,
        )
        print("[OK] zip_url atualizado em SAYA_KV.")

    if key_file.is_file():
        key_hex = key_file.read_text(encoding="utf-8").strip().lower()
        if re.fullmatch(r"[0-9a-f]{64}", key_hex):
            print("[CF] Salvando asset_key_hex no KV SAYA_KV...")
            run_wrangler(
                ["kv", "key", "put", "asset_key_hex", key_hex, f"--namespace-id={kv_id}", "--remote"],
                check=True,
                capture=True,
            )
            print("[OK] asset_key_hex atualizado em SAYA_KV.")
        else:
            print(f"[AVISO] {key_file} não contém uma chave hex válida de 64 caracteres.")


def ensure_pages_project() -> None:
    print(f"[CF] Garantindo que o projeto Pages '{PROJECT_NAME}' exista...")
    res = run_wrangler(
        ["pages", "project", "create", PROJECT_NAME, "--production-branch=main"],
        check=False,
        capture=True,
    )
    if res.returncode == 0:
        print(f"[OK] Projeto '{PROJECT_NAME}' criado.")
    else:
        combined = (res.stdout or "") + (res.stderr or "")
        if "already exists" in combined.lower() or "8000002" in combined:
            print(f"[OK] Projeto '{PROJECT_NAME}' já existe.")
        else:
            print("[INFO] Seguindo para o deploy...")


def deploy_pages() -> None:
    deploy_dir = "dist-min" if (ROOT / "dist-min").is_dir() else "dist"
    print(f"\n[CF] Fazendo deploy de {deploy_dir}/ + functions/ para '{PROJECT_NAME}'...")
    run_wrangler(
        ["pages", "deploy", deploy_dir, f"--project-name={PROJECT_NAME}"],
        check=True,
        capture=False,
    )
    print(f"\n[OK] Deploy concluído: https://{PROJECT_NAME}.pages.dev")
    print(f"[OK] Painel admin:     https://{PROJECT_NAME}.pages.dev/admin")


def main() -> None:
    parser = argparse.ArgumentParser(description="Setup Cloudflare Pages + KV for Saya no Uta")
    parser.add_argument("--zip-url", default="", help="URL do saya-assets.zip(.enc) para gravar em SAYA_KV")
    parser.add_argument("--key-file", default="saya-asset.key", help="Arquivo com chave AES-256 hex")
    parser.add_argument("--boot-zip", default="saya-boot.zip", help="Zip mínimo de avisos/logos para subir no KV")
    args = parser.parse_args()

    try:
        kv_id = ensure_kv_namespace()
        write_wrangler_toml(kv_id)
        ensure_admin_password(kv_id)
        sync_asset_config_to_kv(kv_id, args.zip_url.strip(), Path(args.key_file))
        sync_boot_zip_to_kv(kv_id, Path(args.boot_zip))
        ensure_pages_project()
        deploy_pages()
    except subprocess.CalledProcessError as e:
        print(f"\n[ERRO] Falha ao executar Wrangler (código {e.returncode}).")
        print("Se ainda não fez login na Cloudflare, rode: npx wrangler login")
        sys.exit(1)
    except Exception as e:
        print(f"\n[ERRO] {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()

#!/usr/bin/env bash
# Descarga y descifra el paquete de correcciones en ~/skano_fix (no despliega nada).
set -euo pipefail
WANT=${1:?sha256}; REF=${2:?ref}
rm -rf ~/skano_fix && mkdir -p ~/skano_fix && cd ~/skano_fix
curl -fsSLo f.enc "https://raw.githubusercontent.com/skanoalerta-maker/skano.cl/$REF/paquete_fix.enc"
[ "$(sha256sum f.enc | cut -d' ' -f1)" = "$WANT" ] || { echo "DETENIDO: paquete distinto"; exit 1; }
read -rs -p "Clave del paquete: " K; echo
printf '%s' "$K" | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in f.enc -pass stdin | tar -xz; unset K
echo "FIX_LISTO $(ls ~/skano_fix/paquete_hotfix/hosting/nuevo/*/* | wc -l) archivos"

#!/usr/bin/env bash
# Cloud Shell: descarga y descifra el paquete de despliegue de SKANO Empresas.
#   bash preparar.sh <sha256-esperado>
# Pide la clave del paquete sin mostrarla. No despliega nada.
set -euo pipefail
WANT=${1:?indica el sha256 esperado}
REF=${2:-deploy/judicial-documentos}
D=~/skano_paquete
rm -rf "$D" && mkdir -p "$D" && cd "$D"
curl -fsSLo paquete.enc "https://raw.githubusercontent.com/skanoalerta-maker/skano.cl/$REF/paquete.enc"
GOT=$(sha256sum paquete.enc | cut -d' ' -f1)
[ "$GOT" = "$WANT" ] || { echo "DETENIDO: el paquete no coincide ($GOT)"; exit 1; }
read -rs -p "Clave del paquete: " K; echo
printf '%s' "$K" | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in paquete.enc -pass stdin | tar -xz
unset K
cd paquete_docs && chmod +x *.sh
echo "PAQUETE_LISTO $(pwd) | funciones nuevas: $(ls nuevo/functions_judicial/src/services | wc -l) servicios | hosting: $(python3 -c "import json;print(len(json.load(open('hosting/manifiesto.json'))['nuevo']))") archivos"

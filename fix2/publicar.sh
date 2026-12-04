#!/usr/bin/env bash
# Publica 7 archivos del panel y del portal (ingreso al primer intento y mensaje de App Check).
# Solo Hosting; no cambia Functions ni datos. Se detiene si lo publicado no es lo esperado.
set -euo pipefail
P=skano-judicial-prd
HERE=$(cd "$(dirname "$0")" && pwd)
[ "$(gcloud config get-value project 2>/dev/null)" = "$P" ] || { echo "DETENIDO: proyecto activo distinto de $P"; exit 1; }
python3 "$HERE/hosting_documentos.py" plan | tee /tmp/plan2.txt | grep -E "CAMBIOS|INESPERADOS|DETENIDO"
grep -q "INESPERADOS 0" /tmp/plan2.txt || { echo "DETENIDO"; exit 1; }
python3 "$HERE/hosting_documentos.py" publicar | tee /tmp/pub2.txt | grep -E "PUBLICADO|VERIFICACION|DETENIDO"
grep -q VERIFICACION_OK /tmp/pub2.txt || { echo "FALLO EN HOSTING"; exit 1; }
cd ~/skano_paquete/paquete_docs/nuevo
node functions_judicial/scripts/hosted_smoke.js --project $P --web https://empresas.skano.cl --expect-headers 2>&1 | grep -E "^(FAIL|[0-9]+/)"
node functions_judicial/scripts/verificar_dominio.js --fase final 2>&1 | grep -E "^(FAIL|[0-9]+/)"
echo "PUBLICACION_LISTA"

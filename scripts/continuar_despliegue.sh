#!/usr/bin/env bash
# Continúa el despliegue autorizado: reintenta la función por evento
# mailDispatchOnCreate (permisos de Eventarc en propagación), verifica las 58
# funciones, publica Hosting y ejecuta las pruebas posteriores.
set -uo pipefail
P=skano-judicial-prd
HERE=~/skano_paquete/paquete_docs
cd "$HERE/nuevo" || exit 1
ok=no
for i in 1 2 3 4; do
  echo "== Intento $i: mailDispatchOnCreate"
  if firebase deploy --config firebase.judicial.json --project $P --only functions:judicial:mailDispatchOnCreate --non-interactive 2>&1 | tail -6 | tee /tmp/trig.txt | grep -q "Deploy complete"; then ok=si; break; fi
  cat /tmp/trig.txt; echo "esperando 120 s…"; sleep 120
done
[ "$ok" = si ] || { echo "DETENIDO: mailDispatchOnCreate no se pudo crear"; exit 1; }
echo "== Verificación de las 58 funciones"
node functions_judicial/scripts/verify_functions.js --project $P 2>&1 | tail -8 | tee /tmp/vf.txt
grep -q "^OK: 58" /tmp/vf.txt || { echo "DETENIDO: verificación de funciones con problemas"; exit 1; }
echo "== Hosting: archivos del panel y del portal"
python3 "$HERE/hosting_documentos.py" publicar | tee /tmp/publicar_hosting.txt | grep -E "PUBLICADO|VERIFICACION|DETENIDO|ERROR"
grep -q "VERIFICACION_OK" /tmp/publicar_hosting.txt || { echo "FALLO EN HOSTING"; exit 1; }
echo "== Pruebas posteriores"
node functions_judicial/scripts/hosted_smoke.js --project $P --web https://$P.web.app --expect-headers 2>&1 | grep -E "^(FAIL|[0-9]+/)"
node functions_judicial/scripts/hosted_smoke.js --project $P --web https://empresas.skano.cl --expect-headers 2>&1 | grep -E "^(FAIL|[0-9]+/)"
node functions_judicial/scripts/verificar_dominio.js --fase final 2>&1 | grep -E "^(FAIL|[0-9]+/)"
GOOGLE_CLOUD_PROJECT=$P node "$HERE/verificar_datos.js" 2>&1 | grep -E "VERIFICACION|ESTADO_CAMBIARIA|con_alertas"
echo "DESPLIEGUE_COMPLETO $(grep -o 'ANTERIOR (para revertir): [^ ]*' /tmp/publicar_hosting.txt)"

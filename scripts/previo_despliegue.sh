#!/usr/bin/env bash
# Comprobaciones previas al despliegue de SKANO Empresas (SOLO LECTURA).
# No publica nada: el ensayo de Functions usa --dry-run.
set -uo pipefail
P=skano-judicial-prd
D=~/skano_paquete/paquete_docs
cd "$D" || exit 1
R() { echo; echo "== $*"; }
R "1. Dependencias del código nuevo"
(cd nuevo/functions_judicial && npm ci --no-audit --no-fund >/dev/null 2>&1 && echo "npm ci OK") || echo "FAIL npm ci"
R "2. Pruebas unitarias del código nuevo"
(cd nuevo/functions_judicial && node --test --test-reporter=tap test/*.test.js 2>&1 | grep -E "^# (pass|fail)")
R "3. Plan de Hosting (debe decir INESPERADOS 0)"
python3 hosting_documentos.py plan | grep -E "CAMBIOS|INESPERADOS|PLAN_OK|DETENIDO"
R "4. Secreto y Zoho CPaaS"
gcloud secrets versions list SKANO_EMPRESAS_MAIL_TOKEN --project $P --format='value(name,state)' | paste -sd' ' -
gcloud secrets get-iam-policy SKANO_EMPRESAS_MAIL_TOKEN --project $P --format=json | grep -q "skano-judicial-fn@" && echo "acceso: skano-judicial-fn OK" || echo "FAIL acceso al secreto"
R "5. Dominio empresas.skano.cl"
node nuevo/functions_judicial/scripts/verificar_dominio.js --fase final 2>&1 | grep -E "^(FAIL|[0-9]+/)"
R "6. Producción actual (prueba de humo anónima)"
(cd nuevo && node functions_judicial/scripts/hosted_smoke.js --project $P --web https://$P.web.app --expect-headers 2>&1 | grep -E "^(FAIL|[0-9]+/)")
(cd nuevo && node functions_judicial/scripts/hosted_smoke.js --project $P --web https://empresas.skano.cl --expect-headers 2>&1 | grep -E "^(FAIL|[0-9]+/)")
R "7. Otros servicios de SKANO (solo lectura)"
for u in https://skano.cl/ https://www.skano.cl/ https://skano-app-e734d.web.app/ https://skano-app-e734d.firebaseapp.com/; do
  echo "$u -> $(curl -s -o /dev/null -L -w '%{http_code}' --max-time 15 "$u")"
done
R "8. Datos de producción (solo lectura)"
GOOGLE_CLOUD_PROJECT=$P node verificar_datos.js 2>&1 | grep -E "VERIFICACION|\"total\"|ESTADO_CAMBIARIA|con_alertas" | head -12
R "9. Ensayo del despliegue de Functions (--dry-run, no publica)"
command -v firebase >/dev/null || export FIREBASE_CLI="npx --yes firebase-tools@latest"
(cd nuevo && node functions_judicial/scripts/deploy_judicial.js --project $P --only functions --dry-run-only 2>&1 | tail -15)
echo; echo "PREVIO_COMPLETO"

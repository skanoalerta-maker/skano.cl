#!/usr/bin/env bash
# 1) ¿La clave que quedó visible en el historial de la terminal es la misma
#    que la versión activa del secreto? (compara huellas SHA-256, sin mostrarlas)
# 2) Quita del historial de bash las líneas que contienen claves de Zoho.
# 3) Pruebas unitarias del paquete: resumen y fallas.
P=skano-judicial-prd
cur=$(gcloud secrets versions access latest --secret SKANO_EMPRESAS_MAIL_TOKEN --project $P | sed -E 's/^[[:space:]]*[Zz]oho-enczapikey[[:space:]]+//' | tr -d '\r\n' | sha256sum | cut -c1-64)
n=0; same=no
for h in ~/.bash_history; do
  [ -f "$h" ] || continue
  while read -r tok; do
    n=$((n+1)); [ "$(printf '%s' "$tok" | sha256sum | cut -c1-64)" = "$cur" ] && same=si
  done < <(grep -oE 'wSsV[A-Za-z0-9+/=]{40,}' "$h" | sort -u)
  sed -i '/enczapikey\|wSsV[A-Za-z0-9+\/=]\{40,\}/d' "$h"
done
echo "CLAVES_EN_HISTORIAL $n | IGUAL_A_LA_ACTIVA $same | historial limpiado"
history -c 2>/dev/null
cd ~/skano_paquete/paquete_docs/nuevo/functions_judicial && node --test test/*.test.js > ~/t.log 2>&1
grep -E "^# (pass|fail)" ~/t.log
grep -E "^not ok|^    not ok" ~/t.log | head -10
grep -E -A14 "^    not ok|^not ok" ~/t.log | grep -E "error:|expected|actual|message|Error" | head -12

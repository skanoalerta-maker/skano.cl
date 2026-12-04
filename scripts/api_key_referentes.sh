#!/usr/bin/env bash
# Restringe la API key web de skano-judicial-prd a los dominios propios de
# SKANO Empresas (referentes HTTP). Conserva las APIs permitidas que tenga.
#   bash api_key_referentes.sh ver       (solo lectura)
#   bash api_key_referentes.sh aplicar   (pide escribir RESTRINGIR)
set -euo pipefail
P=skano-judicial-prd
MODE=${1:-ver}
[ "$(gcloud config get-value project 2>/dev/null)" = "$P" ] || { echo "DETENIDO: proyecto activo distinto de $P"; exit 1; }
H=(-H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H "Content-Type: application/json")
API_KEY=$(curl -fsS "https://$P.web.app/judicial-env.mjs" | awk '/HOSTED/{f=1} f' | sed -n 's/.*apiKey: "\([^"]*\)".*/\1/p' | head -1)
NAME=$(gcloud services api-keys lookup "$API_KEY" --format='value(name)')
J=$(curl -fsS "${H[@]}" "https://apikeys.googleapis.com/v2/$NAME")
printf '%s' "$J" | python3 -c '
import json,sys
k=json.load(sys.stdin); r=k.get("restrictions",{})
print("clave:", k.get("displayName") or k["name"].split("/")[-1])
print("referentes:", r.get("browserKeyRestrictions",{}).get("allowedReferrers","SIN_RESTRICCION"))
print("apis:", [t.get("service") for t in r.get("apiTargets",[])] or "TODAS")'
[ "$MODE" = "aplicar" ] || exit 0
read -r -p "Escribe exactamente: RESTRINGIR > " OK
[ "$OK" = "RESTRINGIR" ] || { echo "Cancelado."; exit 1; }
BODY=$(printf '%s' "$J" | python3 -c '
import json,sys
r=json.load(sys.stdin).get("restrictions",{})
r["browserKeyRestrictions"]={"allowedReferrers":["https://empresas.skano.cl/*","https://skano-judicial-prd.web.app/*","https://skano-judicial-prd.firebaseapp.com/*"]}
print(json.dumps({"restrictions":r}))')
curl -fsS -X PATCH "${H[@]}" "https://apikeys.googleapis.com/v2/$NAME?updateMask=restrictions" -d "$BODY" >/dev/null
echo "API_KEY_RESTRINGIDA (los cambios tardan hasta 5 minutos en aplicarse)"

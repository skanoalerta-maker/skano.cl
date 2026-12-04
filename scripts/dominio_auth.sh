#!/usr/bin/env bash
# Firebase Authentication, App Check (reCAPTCHA Enterprise) y la API key web
# frente al dominio empresas.skano.cl, SOLO en skano-judicial-prd.
#
#   bash dominio_auth.sh revisar   (solo lectura: muestra qué falta)
#   bash dominio_auth.sh aplicar   (AGREGA empresas.skano.cl donde falte;
#                                   pide escribir AGREGAR empresas.skano.cl)
#
# Nunca quita dominios existentes, no toca skano-app-e734d ni muestra claves:
# solo informa listas de dominios. Requiere Cloud Shell autorizado.
set -euo pipefail
P=skano-judicial-prd
D=empresas.skano.cl
MODE=${1:-revisar}
[ "$(gcloud config get-value project 2>/dev/null)" = "$P" ] || { echo "DETENIDO: proyecto activo distinto de $P"; exit 1; }
TOKEN=$(gcloud auth print-access-token)
H=(-H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: $P" -H "Content-Type: application/json")
ENV=$(curl -fsS "https://$P.web.app/judicial-env.mjs")
ENV=$(printf '%s' "$ENV" | awk '/HOSTED/{f=1} f')
SITE_KEY=$(printf '%s' "$ENV" | sed -n 's/.*appCheckSiteKey: "\([^"]*\)".*/\1/p' | head -1)
API_KEY=$(printf '%s' "$ENV" | sed -n 's/.*apiKey: "\([^"]*\)".*/\1/p' | head -1)
[ -n "$SITE_KEY" ] && [ -n "$API_KEY" ] || { echo "DETENIDO: no se pudo leer la configuración pública del portal"; exit 1; }

echo "== 1. Firebase Authentication: dominios autorizados"
AUTH=$(curl -fsS "${H[@]}" "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config")
DOMS=$(printf '%s' "$AUTH" | python3 -c 'import json,sys;print("\n".join(json.load(sys.stdin).get("authorizedDomains",[])))')
echo "$DOMS" | sed 's/^/   /'
AUTH_OK=$(echo "$DOMS" | grep -qx "$D" && echo si || echo no)
echo "   $D autorizado: $AUTH_OK"

echo "== 2. App Check: dominios de la clave reCAPTCHA Enterprise"
RC=$(curl -fsS "${H[@]}" "https://recaptchaenterprise.googleapis.com/v1/projects/$P/keys/$SITE_KEY")
RDOMS=$(printf '%s' "$RC" | python3 -c 'import json,sys;w=json.load(sys.stdin).get("webSettings",{});print("TODOS" if w.get("allowAllDomains") else "\n".join(w.get("allowedDomains",[])))')
echo "$RDOMS" | sed 's/^/   /'
RC_OK=$( { [ "$RDOMS" = "TODOS" ] || echo "$RDOMS" | grep -qx "$D" || echo "$RDOMS" | grep -qx "skano.cl"; } && echo si || echo no)
echo "   $D permitido: $RC_OK"

echo "== 3. API key web: referentes HTTP permitidos"
KEY_NAME=$(gcloud services api-keys lookup "$API_KEY" --format='value(name)')
KEYJSON=$(curl -fsS "${H[@]}" "https://apikeys.googleapis.com/v2/$KEY_NAME")
REFS=$(printf '%s' "$KEYJSON" | python3 -c 'import json,sys;r=json.load(sys.stdin).get("restrictions",{}).get("browserKeyRestrictions",{}).get("allowedReferrers");print("SIN_RESTRICCION" if r is None else "\n".join(r))')
echo "$REFS" | sed 's/^/   /'
REF_OK=$( { [ "$REFS" = "SIN_RESTRICCION" ] || echo "$REFS" | grep -qE "^(https://)?$D/?\*?$|^(https://)?$D/\*$|^\*\.skano\.cl"; } && echo si || echo no)
echo "   $D permitido: $REF_OK"

if [ "$MODE" != "aplicar" ]; then
  echo "RESUMEN auth=$AUTH_OK appcheck=$RC_OK apikey=$REF_OK (solo lectura; nada modificado)"
  exit 0
fi

read -r -p "Escribe exactamente: AGREGAR $D > " OK
[ "$OK" = "AGREGAR $D" ] || { echo "Cancelado."; exit 1; }
if [ "$AUTH_OK" = no ]; then
  BODY=$(printf '%s' "$AUTH" | python3 -c "import json,sys;d=json.load(sys.stdin)['authorizedDomains'];d.append('$D');print(json.dumps({'authorizedDomains':d}))")
  curl -fsS -X PATCH "${H[@]}" "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config?updateMask=authorizedDomains" -d "$BODY" >/dev/null
  echo "Auth: $D agregado."
fi
if [ "$RC_OK" = no ]; then
  BODY=$(printf '%s' "$RC" | python3 -c "import json,sys;w=json.load(sys.stdin)['webSettings'];d=w.get('allowedDomains',[]);d.append('$D');print(json.dumps({'webSettings':{'allowedDomains':d}}))")
  curl -fsS -X PATCH "${H[@]}" "https://recaptchaenterprise.googleapis.com/v1/projects/$P/keys/$SITE_KEY?updateMask=webSettings.allowedDomains" -d "$BODY" >/dev/null
  echo "App Check: $D agregado a la clave reCAPTCHA."
fi
if [ "$REF_OK" = no ]; then
  # Se conserva el resto de las restricciones (APIs permitidas) y solo se agrega el referente.
  BODY=$(printf '%s' "$KEYJSON" | python3 -c "import json,sys;r=json.load(sys.stdin)['restrictions'];b=r.setdefault('browserKeyRestrictions',{}).setdefault('allowedReferrers',[]);b.append('https://$D/*');print(json.dumps({'restrictions':r}))")
  curl -fsS -X PATCH "${H[@]}" "https://apikeys.googleapis.com/v2/$KEY_NAME?updateMask=restrictions" -d "$BODY" >/dev/null
  echo "API key: https://$D/* agregado (las demás restricciones se conservan)."
fi
echo "DOMINIO_AUTH_LISTO"

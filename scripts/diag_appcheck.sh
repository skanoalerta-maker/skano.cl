#!/usr/bin/env bash
# Diagnóstico SOLO LECTURA de App Check / reCAPTCHA / API key / Auth para skano-judicial-prd.
P=skano-judicial-prd
H=(-H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P")
ENV=$(curl -fsS "https://empresas.skano.cl/judicial-env.mjs" | awk '/HOSTED/{f=1} f')
SITE=$(printf '%s' "$ENV" | sed -n 's/.*appCheckSiteKey: "\([^"]*\)".*/\1/p' | head -1)
APPID=$(printf '%s' "$ENV" | sed -n 's/.*appId: "\([^"]*\)".*/\1/p' | head -1)
APIKEY=$(printf '%s' "$ENV" | sed -n 's/.*apiKey: "\([^"]*\)".*/\1/p' | head -1)
echo "== Clave reCAPTCHA (sin mostrar su valor completo): ${SITE:0:6}…"
curl -sS "${H[@]}" "https://recaptchaenterprise.googleapis.com/v1/projects/$P/keys/$SITE" | python3 -c '
import json,sys; k=json.load(sys.stdin)
if "error" in k: print("ERROR", k["error"].get("status"), k["error"].get("message")); raise SystemExit
w=k.get("webSettings",{}); print("tipo", w.get("integrationType"), "| dominios", w.get("allowedDomains"), "| todos", w.get("allowAllDomains"), "| desafío", w.get("challengeSecurityPreference"), "| pruebas", k.get("testingOptions"))'
echo "== Métricas reCAPTCHA (últimos días)"
curl -sS "${H[@]}" "https://recaptchaenterprise.googleapis.com/v1/projects/$P/keys/$SITE/metrics" | python3 -c '
import json,sys; m=json.load(sys.stdin)
for d in (m.get("scoreMetrics") or [])[-3:]: print(d.get("overallMetrics",{}).get("scoreBuckets"))
print("ERROR", m["error"]["message"]) if "error" in m else None' 2>/dev/null
echo "== App Check: proveedor de la app web"
curl -sS "${H[@]}" "https://firebaseappcheck.googleapis.com/v1/projects/$P/apps/$APPID/recaptchaEnterpriseConfig" | python3 -c 'import json,sys; c=json.load(sys.stdin); print(c.get("siteKey","")[:6]+"…", "ttl", c.get("tokenTtl"), c.get("error",{}).get("message",""))'
echo "== App Check: aplicación obligatoria por servicio"
curl -sS "${H[@]}" "https://firebaseappcheck.googleapis.com/v1beta/projects/$P/services?pageSize=20" | python3 -c 'import json,sys; [print(s["name"].split("/")[-1], s.get("enforcementMode")) for s in json.load(sys.stdin).get("services",[])]'
echo "== API key: referentes"
NAME=$(gcloud services api-keys lookup "$APIKEY" --format='value(name)')
curl -sS "${H[@]}" "https://apikeys.googleapis.com/v2/$NAME" | python3 -c 'import json,sys; r=json.load(sys.stdin).get("restrictions",{}); print(r.get("browserKeyRestrictions")); print("apis:", ",".join(sorted(t["service"].split(".")[0] for t in r.get("apiTargets",[]))))'
echo "== Prueba de intercambio App Check con Referer empresas.skano.cl (token falso: espera 400 por token, no 403 por clave)"
curl -sS -o /tmp/ex.txt -w "%{http_code}\n" -X POST -H "Content-Type: application/json" -H "Referer: https://empresas.skano.cl/portal/" \
  "https://firebaseappcheck.googleapis.com/v1/projects/$P/apps/$APPID:exchangeRecaptchaEnterpriseToken?key=$APIKEY" -d '{"recaptchaEnterpriseToken":"x"}'; head -c 300 /tmp/ex.txt; echo
echo "== Prueba de Auth con Referer empresas.skano.cl"
curl -sS -o /tmp/au.txt -w "%{http_code}\n" -X POST -H "Content-Type: application/json" -H "Referer: https://empresas.skano.cl/portal/" \
  "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$APIKEY" -d '{"email":"no-existe@ejemplo.invalid","password":"x","returnSecureToken":true}'; head -c 300 /tmp/au.txt; echo
echo DIAG_FIN

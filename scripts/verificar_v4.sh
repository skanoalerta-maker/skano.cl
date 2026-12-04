#!/usr/bin/env bash
# Verificación de la clave nueva y estado previo al despliegue (sin mostrar credenciales).
set -uo pipefail
P=skano-judicial-prd; S=SKANO_EMPRESAS_MAIL_TOKEN
cd ~/skano_paquete/paquete_docs || exit 1
LATEST=$(gcloud secrets versions list $S --project $P --filter='state:ENABLED' --sort-by='~createTime' --format='value(name)' | head -1 | awk -F/ '{print $NF}')
echo "== 1. Formato de la versión $LATEST"
bash ~/d.sh
send() { # $1 versión, $2 destinatario: envío real; imprime solo estado y códigos
  V="$1" TO="$2" python3 - <<'PY'
import json, os, subprocess, urllib.request, urllib.error, datetime
tok = subprocess.run(["gcloud","secrets","versions","access",os.environ["V"],"--secret","SKANO_EMPRESAS_MAIL_TOKEN","--project","skano-judicial-prd"],capture_output=True,text=True).stdout.strip()
if tok.lower().startswith("zoho-enczapikey"): tok = tok.split(None,1)[1].strip()
if not tok: print("SIN_ACCESO_A_LA_VERSION"); raise SystemExit
now = datetime.datetime.now().strftime("%d-%m-%Y %H:%M")
body = {"from":{"address":"notificaciones@skano.cl","name":"SKANO Empresas"},"to":[{"email_address":{"address":os.environ["TO"]}}],
        "reply_to":[{"address":"empresas@skano.cl","name":"SKANO Empresas"}],
        "subject":f"[PRUEBA] SKANO Empresas · clave versión {os.environ['V']}","textbody":f"Prueba técnica ({now}). No requiere respuesta.",
        "htmlbody":f"<p>Prueba técnica del servicio de correo de <b>SKANO Empresas</b> ({now}).</p>","track_opens":False,"track_clicks":False}
req = urllib.request.Request("https://cpaas.zoho.com/v1.1/email", data=json.dumps(body).encode(), method="POST",
      headers={"Content-Type":"application/json","Accept":"application/json","Authorization":"Zoho-enczapikey "+tok})
try:
    with urllib.request.urlopen(req, timeout=20) as r:
        j=json.load(r); print("ZOHO_OK HTTP", r.status, (j.get("data") or [{}])[0].get("code"), "request_id", j.get("request_id"))
except urllib.error.HTTPError as e:
    raw=e.read().decode(errors="replace").replace(tok,"[oculto]")
    try:
        j=json.loads(raw); err=j.get("error") or j.get("data") or {}; det=(err.get("details") or [{}])[0] if isinstance(err.get("details"),list) else {}
        print("ZOHO_RECHAZA HTTP", e.code, err.get("code") or err.get("error_code"), det.get("code",""), (det.get("message") or err.get("message") or "")[:120])
    except Exception: print("ZOHO_RECHAZA HTTP", e.code)
PY
}
echo "== 2. Envío real con la versión $LATEST a empresas@skano.cl"
R4=$(send "$LATEST" empresas@skano.cl); echo "$R4"
echo "== 3. Claves anteriores (deben ser rechazadas por Zoho)"
for v in $(gcloud secrets versions list $S --project $P --format='value(name)' | awk -F/ '{print $NF}' | sort -n); do
  [ "$v" = "$LATEST" ] && continue
  st=$(gcloud secrets versions describe $v --secret $S --project $P --format='value(state)')
  if [ "$st" != "ENABLED" ]; then gcloud secrets versions enable $v --secret $S --project $P >/dev/null 2>&1; fi
  echo "versión $v: $(send "$v" empresas@skano.cl)"
  gcloud secrets versions disable $v --secret $S --project $P >/dev/null 2>&1
done
echo "== 4. Estado de las versiones"
if echo "$R4" | grep -q ZOHO_OK; then echo "versión $LATEST operativa; las anteriores quedan desactivadas"; else gcloud secrets versions enable 3 --secret $S --project $P >/dev/null 2>&1; echo "ATENCION: la versión $LATEST no funciona; se mantiene la 3 activa"; fi
gcloud secrets versions list $S --project $P --format='value(name,state)' | awk -F/ '{print $NF}' | paste -sd' ' -
echo "== 5. Respaldo de producción"
ls -lh ~/respaldo_skano_empresas_*.tar.gz | awk '{print $5, $9}'
gcloud storage ls gs://$P-respaldos/ | sed 's#gs://[^/]*/##' | paste -sd' ' -
gcloud firestore operations list --project $P --format='value(metadata.operationState,metadata.outputUriPrefix)' --limit 3 2>/dev/null | head -3
echo "== 6. Dominio y SSL"
node nuevo/functions_judicial/scripts/verificar_dominio.js --fase final 2>&1 | grep -E "^(FAIL|OK +certificado|[0-9]+/)"
echo "VERIFICACION_V4_COMPLETA"

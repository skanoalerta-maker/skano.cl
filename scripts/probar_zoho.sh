#!/usr/bin/env bash
# Prueba REAL de la conexión con Zoho CPaaS usando el secreto de Secret
# Manager. Envía UN correo técnico a una dirección @skano.cl (por defecto
# empresas@skano.cl). Muestra solo el estado HTTP, el código y el request_id:
# nunca imprime la credencial.
set -euo pipefail
P=skano-judicial-prd
TO=${1:-empresas@skano.cl}
[[ "$TO" =~ ^[a-z0-9._-]+@skano\.cl$ ]] || { echo "Solo direcciones @skano.cl"; exit 1; }
[ "$(gcloud config get-value project 2>/dev/null)" = "$P" ] || { echo "DETENIDO: proyecto activo distinto de $P"; exit 1; }
echo "Versiones del secreto: $(gcloud secrets versions list SKANO_EMPRESAS_MAIL_TOKEN --project $P --format='value(name)' --filter='state:ENABLED' | paste -sd, -)"
TO="$TO" python3 - <<'PY'
import json, os, subprocess, urllib.request, urllib.error, datetime
tok = subprocess.run(["gcloud","secrets","versions","access","latest","--secret","SKANO_EMPRESAS_MAIL_TOKEN","--project","skano-judicial-prd"],capture_output=True,text=True,check=True).stdout.strip()
if tok.lower().startswith("zoho-enczapikey"): tok = tok.split(None,1)[1].strip()
now = datetime.datetime.now().strftime("%d-%m-%Y %H:%M")
body = {"from":{"address":"notificaciones@skano.cl","name":"SKANO Empresas"},
        "to":[{"email_address":{"address":os.environ["TO"]}}],
        "reply_to":[{"address":"empresas@skano.cl","name":"SKANO Empresas"}],
        "subject":"[PRUEBA] SKANO Empresas · conexión Zoho CPaaS",
        "textbody":f"Prueba técnica de conexión del servicio de correo de SKANO Empresas ({now}). No requiere respuesta.",
        "htmlbody":f"<p>Prueba técnica de conexión del servicio de correo de <b>SKANO Empresas</b> ({now}).</p><p>No requiere respuesta.</p>",
        "client_reference":"prueba-conexion-cloudshell","track_opens":False,"track_clicks":False}
req = urllib.request.Request("https://cpaas.zoho.com/v1.1/email", data=json.dumps(body).encode(), method="POST",
      headers={"Content-Type":"application/json","Accept":"application/json","Authorization":"Zoho-enczapikey "+tok})
try:
    with urllib.request.urlopen(req, timeout=20) as r:
        j = json.load(r); d=(j.get("data") or [{}])[0]
        print("ZOHO_OK HTTP", r.status, d.get("code"), "request_id", j.get("request_id"))
except urllib.error.HTTPError as e:
    raw = e.read().decode(errors="replace").replace(tok, "[oculto]")
    try:
        j=json.loads(raw); err=j.get("error") or j.get("data") or {}
        det=(err.get("details") or [{}])[0] if isinstance(err.get("details"),list) else {}
        print("ZOHO_ERROR HTTP", e.code, err.get("code") or err.get("error_code"), det.get("code",""), (det.get("message") or err.get("message") or "")[:200])
    except Exception:
        print("ZOHO_ERROR HTTP", e.code, raw[:200])
PY

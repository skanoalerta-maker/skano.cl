#!/usr/bin/env bash
# Conexión de empresas.skano.cl al sitio de Firebase Hosting skano-judicial-prd.
#   bash dominio_hosting.sh estado   (solo lectura: dominios del sitio y su estado)
#   bash dominio_hosting.sh crear    (registra el dominio en Hosting y muestra los
#                                     registros DNS exactos que hay que crear en
#                                     Cloudflare; NO modifica el DNS)
# No toca otros sitios, ni skano-app-e734d, ni el DNS. Requiere Cloud Shell.
set -euo pipefail
P=skano-judicial-prd
SITE=skano-judicial-prd
D=empresas.skano.cl
MODE=${1:-estado}
[ "$(gcloud config get-value project 2>/dev/null)" = "$P" ] || { echo "DETENIDO: proyecto activo distinto de $P"; exit 1; }
H=(-H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H "Content-Type: application/json")
API="https://firebasehosting.googleapis.com/v1beta1/projects/$P/sites/$SITE/customDomains"

cat > /tmp/mostrar_dominio.py <<'PY'
import json,sys
d=json.load(sys.stdin)
print("dominio:", d.get("name","").split("/")[-1])
print("estado host:", d.get("hostState"), "| propiedad:", d.get("ownershipState"), "| certificado:", (d.get("cert") or {}).get("state"))
upd=d.get("requiredDnsUpdates") or {}
for kind in ("discovered","desired"):
    for rs in upd.get(kind,[]) or []:
        for r in rs.get("records",[]) or []:
            print("  %-9s %-5s %s -> %s (%s)" % (kind, r.get("type"), r.get("domainName"), r.get("rdata"), r.get("requiredAction","")))
dns=((d.get("cert") or {}).get("verification") or {}).get("dns") or {}
for rs in dns.get("desired",[]) or []:
    for r in rs.get("records",[]) or []:
        print("  ssl-acme  %-5s %s -> %s" % (r.get("type"), r.get("domainName"), r.get("rdata")))
for i in d.get("issues",[]) or []:
    print("  aviso:", i.get("message"))
PY
show() { python3 /tmp/mostrar_dominio.py; }

if [ "$MODE" = "estado" ]; then
  curl -fsS "${H[@]}" "$API" | python3 -c 'import json,sys;[print(c["name"].split("/")[-1], c.get("hostState"), c.get("ownershipState"), (c.get("cert") or {}).get("state")) for c in json.load(sys.stdin).get("customDomains",[])]' || true
  curl -fsS "${H[@]}" "$API/$D" 2>/dev/null | show || echo "$D aún no está registrado en Hosting."
  exit 0
fi
if [ "$MODE" = "crear" ]; then
  if curl -fsS "${H[@]}" "$API/$D" >/dev/null 2>&1; then echo "$D ya está registrado:"; curl -fsS "${H[@]}" "$API/$D" | show; exit 0; fi
  read -r -p "Escribe exactamente: CONECTAR $D > " OK
  [ "$OK" = "CONECTAR $D" ] || { echo "Cancelado."; exit 1; }
  curl -fsS -X POST "${H[@]}" "$API?customDomainId=$D" -d '{}' >/dev/null
  echo "Registrado. Esperando los registros requeridos…"; sleep 20
  curl -fsS "${H[@]}" "$API/$D" | show
  echo "Crea esos registros en Cloudflare con el proxy DESACTIVADO (nube gris) y luego: bash dominio_hosting.sh estado"
  exit 0
fi
echo "Uso: bash dominio_hosting.sh estado|crear"; exit 2

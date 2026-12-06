#!/usr/bin/env bash
# =====================================================================
# SKANO — AUDITORÍA DE SOLO LECTURA antes del piloto controlado.
# Proyectos: skano-app-e734d (civil) y skano-judicial-prd (empresas).
# NO modifica nada: solo lee metadatos y los guarda como respaldo en
# ~/skano_auditoria_<fecha>/ (reglas desplegadas, funciones, código fuente
# desplegado de las funciones a tocar, versión de Hosting, índices, nombres
# de secretos y conteos). No lee datos personales: solo conteos.
# =====================================================================
set -uo pipefail
C=skano-app-e734d; J=skano-judicial-prd
OUT=~/skano_auditoria_$(date +%Y%m%d_%H%M); mkdir -p "$OUT"; cd "$OUT" || exit 1
TOK=$(gcloud auth print-access-token)
api() { curl -s -H "Authorization: Bearer $TOK" -H "x-goog-user-project: $2" "$1"; }
sum() { echo "$1" | tee -a RESUMEN.txt; }
sum "AUDITORIA $(date -Iseconds) usuario=$(gcloud config get-value account 2>/dev/null)"

for P in $C $J; do
  mkdir -p "$P"
  # 1) Funciones (v1 y v2) con región, runtime, estado y última actualización
  gcloud functions list --project "$P" --format=json > "$P/funciones.json" 2>"$P/funciones.err"
  n=$(python3 -c "import json;print(len(json.load(open('$P/funciones.json'))))" 2>/dev/null || echo "?")
  sum "$P FUNCIONES=$n"
  # 2) Reglas desplegadas (Firestore y Storage): fuente exacta de cada release
  api "https://firebaserules.googleapis.com/v1/projects/$P/releases?pageSize=50" "$P" > "$P/reglas_releases.json"
  python3 - "$P" <<'PY'
import json,sys,subprocess,os
P=sys.argv[1]; rel=json.load(open(f"{P}/reglas_releases.json")).get("releases",[])
tok=subprocess.check_output(["gcloud","auth","print-access-token"]).decode().strip()
for r in rel:
    name=r["name"].split("/releases/")[1]; rs=r["rulesetName"]
    j=json.loads(subprocess.check_output(["curl","-s","-H",f"Authorization: Bearer {tok}","-H",f"x-goog-user-project: {P}",f"https://firebaserules.googleapis.com/v1/{rs}"]))
    for f in j.get("source",{}).get("files",[]):
        fn=f"{P}/reglas__{name.replace('/','_')}__{os.path.basename(f['name'])}"
        open(fn,"w").write(f["content"])
    print(f"{P} REGLAS {name} -> {rs.split('/')[-1]} actualizado={r.get('updateTime')}")
PY
  # 3) Secretos (solo nombres y versiones habilitadas; nunca el valor)
  gcloud secrets list --project "$P" --format="value(name)" 2>/dev/null | while read -r s; do
    v=$(gcloud secrets versions list "$s" --project "$P" --filter="state=ENABLED" --format="value(name)" 2>/dev/null | head -1)
    echo "$s v$v"; done > "$P/secretos.txt"
  sum "$P SECRETOS: $(tr '\n' ' ' < "$P/secretos.txt")"
  # 4) Índices compuestos y buckets (respaldos existentes)
  gcloud firestore indexes composite list --project "$P" --format=json > "$P/indices.json" 2>/dev/null
  gcloud storage buckets list --project "$P" --format="value(name)" > "$P/buckets.txt" 2>/dev/null
  sum "$P BUCKETS: $(tr '\n' ' ' < "$P/buckets.txt")"
done

# 5) Código desplegado de las funciones que el piloto tocaría (respaldo + huella)
fuente() { # $1 proyecto $2 función $3 región
  local d="$1/fuente_$2"; mkdir -p "$d"
  gcloud functions describe "$2" --region "$3" --project "$1" --format=json > "$d/describe.json" 2>/dev/null || { sum "$1 $2: NO EXISTE en $3"; return; }
  python3 - "$d" <<'PY'
import json,sys,subprocess
d=sys.argv[1]; j=json.load(open(f"{d}/describe.json"))
src=(j.get("buildConfig",{}).get("source",{}).get("storageSource") or {})
url=f"gs://{src['bucket']}/{src['object']}" if src else j.get("sourceArchiveUrl","")
env=j.get("serviceConfig",{}).get("environmentVariables") or j.get("environmentVariables") or {}
print(f"{d} gen={'2' if 'buildConfig' in j else '1'} runtime={j.get('buildConfig',{}).get('runtime',j.get('runtime'))} actualizado={j.get('updateTime')} fuente={url}")
print(f"{d} variables={sorted(env.keys())}")
open(f"{d}/fuente_url.txt","w").write(url)
PY
  local url; url=$(cat "$d/fuente_url.txt")
  [ -n "$url" ] && gcloud storage cp "$url" "$d/fuente.zip" -q >/dev/null 2>&1 && (cd "$d" && unzip -q -o fuente.zip -d src && find src -name "*.js" -not -path "*/node_modules/*" -exec sha256sum {} \; | sed "s#src/##" | sort -k2 > huellas.txt)
  sum "$1 $2 FUENTE=$( [ -f "$d/fuente.zip" ] && sha256sum "$d/fuente.zip" | cut -c1-16 || echo 'no descargada') ARCHIVOS_JS=$( [ -f "$d/huellas.txt" ] && wc -l < "$d/huellas.txt" || echo 0)"
}
fuente $C processPpuDetection us-central1
fuente $J companyListAlerts southamerica-west1

# 6) Hosting de SKANO Empresas: versión publicada
api "https://firebasehosting.googleapis.com/v1beta1/sites/$J/releases?pageSize=3" "$J" > "$J/hosting_releases.json"
sum "$J HOSTING: $(python3 -c "import json;r=json.load(open('$J/hosting_releases.json')).get('releases',[]);print(r[0]['version']['name'].split('/')[-1], r[0]['releaseTime']) if r else print('?')")"

# 7) Conteos (sin contenido) y banderas del piloto/alertas
cnt() { # $1 proyecto $2 colección
  curl -s -X POST -H "Authorization: Bearer $TOK" -H "x-goog-user-project: $1" -H "content-type: application/json" \
    "https://firestore.googleapis.com/v1/projects/$1/databases/(default)/documents:runAggregationQuery" \
    -d "{\"structuredAggregationQuery\":{\"structuredQuery\":{\"from\":[{\"collectionId\":\"$2\"}]},\"aggregations\":[{\"alias\":\"n\",\"count\":{}}]}}" \
    | python3 -c "import json,sys;d=json.load(sys.stdin);print(d[0]['result']['aggregateFields']['n'].get('integerValue','?') if isinstance(d,list) and 'result' in d[0] else d)"
}
for c in stolen_vehicles police_alerts ocr_scans enterprise_bridge_outbox enterprise_bridge_config; do sum "$C CONTEO $c=$(cnt $C $c)"; done
for c in enterprise_companies enterprise_contracts enterprise_judicial_vehicles enterprise_alerts enterprise_ppu_settings enterprise_ppu_detections enterprise_ppu_events enterprise_mail_outbox; do sum "$J CONTEO $c=$(cnt $J $c)"; done
doc() { api "https://firestore.googleapis.com/v1/projects/$1/databases/(default)/documents/$2" "$1"; }
sum "$C app_config/ppu_security: $(doc $C app_config/ppu_security | python3 -c "import json,sys;d=json.load(sys.stdin);f=d.get('fields',{});print({k:list(v.values())[0] for k,v in f.items() if k in ('enforce_app_check','limits')} if f else d.get('error',{}).get('status','vacío'))")"
sum "$J contratos con detection_alerts_enabled=true: $(curl -s -X POST -H "Authorization: Bearer $TOK" -H "x-goog-user-project: $J" -H "content-type: application/json" "https://firestore.googleapis.com/v1/projects/$J/databases/(default)/documents:runAggregationQuery" -d '{"structuredAggregationQuery":{"structuredQuery":{"from":[{"collectionId":"enterprise_contracts"}],"where":{"fieldFilter":{"field":{"fieldPath":"detection_alerts_enabled"},"op":"EQUAL","value":{"booleanValue":true}}}},"aggregations":[{"alias":"n","count":{}}]}}' | python3 -c "import json,sys;d=json.load(sys.stdin);print(d[0]['result']['aggregateFields']['n'].get('integerValue','?'))")"

cd ~ && tar czf "$OUT.tgz" -C ~ "$(basename "$OUT")" && sha256sum "$OUT.tgz" | tee -a "$OUT/RESUMEN.txt"
echo "FIN_AUDITORIA $OUT.tgz"

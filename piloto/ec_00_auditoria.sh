#!/usr/bin/env bash
# SOLO LECTURA. Auditoría para el Centro de Estado (skano-judicial-prd):
# datos (ec_auditoria.js), Functions (configuración sin valores de variables)
# y reglas publicadas de Firestore/Storage (huella del texto). No escribe.
set -uo pipefail
JUD=skano-judicial-prd; D=~/skano_cd/estado_centro; mkdir -p $D; cd ~/skano_piloto
export NODE_PATH=~/skano_piloto/paquete_cd2/judicial/functions_judicial/node_modules
node ec_auditoria.js $D/auditoria.json || exit 1
gcloud functions list --project $JUD --format=json > $D/fn_raw.json
python3 - $D/fn_raw.json > $D/functions.txt <<'PY'
import json,sys
for f in sorted(json.load(open(sys.argv[1])), key=lambda x: x["name"]):
    s=f.get("serviceConfig",{}); b=f.get("buildConfig",{})
    trig=f.get("eventTrigger",{}).get("eventType","https") if f.get("eventTrigger") else "https"
    print(f["name"].split("/")[-1], f.get("state"), b.get("runtime"), (s.get("serviceAccountEmail") or "").split("@")[0], s.get("availableMemory"),
          "max", s.get("maxInstanceCount"), trig.split(".")[-1], "secretos:", ",".join(x.get("secret","") for x in s.get("secretEnvironmentVariables") or []) or "-",
          "vars:", ",".join(sorted(k for k in (s.get("environmentVariables") or {}) if k!="LOG_EXECUTION_ID")) or "-", f.get("updateTime","")[:10])
PY
TOKEN=$(gcloud auth print-access-token)
python3 - "$TOKEN" $JUD > $D/reglas.txt <<'PY'
import json,sys,hashlib,urllib.request
tok,p=sys.argv[1:3]
def get(u): return json.load(urllib.request.urlopen(urllib.request.Request("https://firebaserules.googleapis.com/v1/"+u,headers={"Authorization":"Bearer "+tok})))
for r in get(f"projects/{p}/releases").get("releases",[]):
    rs=get(r["rulesetName"]); src=rs["source"]["files"][0]["content"]
    print(r["name"].split("/releases/")[-1], r["rulesetName"].split("/")[-1][:8], r.get("updateTime","")[:19], "sha256", hashlib.sha256(src.encode()).hexdigest()[:16], len(src.splitlines()), "líneas")
PY
python3 - $D/auditoria.json > $D/resumen.txt <<'PY'
import json,sys; a=json.load(open(sys.argv[1]))
print("TOMADO", a["tomado_en"])
for c,v in a["colecciones"].items():
    if not v["total"]: continue
    print(f"COL {c} n={v['total']} campos={','.join(sorted(v['campos']))}")
    for k,vals in v["valores"].items(): print(f"   {k}: {json.dumps(vals,ensure_ascii=False)}")
    for k,s in v["submapas"].items(): print(f"   {k}{{}}: {','.join(s)[:300]}")
print("VACIAS", ",".join(c for c,v in a["colecciones"].items() if not v["total"]))
for e in a["empresas"]: print("EMPRESA", json.dumps(e, ensure_ascii=False))
print("CONFIG", json.dumps(a["configuracion"], ensure_ascii=False))
PY
wc -l $D/*.txt; echo AUDITORIA_TERMINADA

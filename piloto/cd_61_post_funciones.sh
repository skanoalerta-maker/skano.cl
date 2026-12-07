#!/usr/bin/env bash
# SOLO LECTURA después del conjunto B. No llama funciones con sesión, no crea
# usuarios ni escribe datos. Comprueba: 60 funciones y cuáles cambiaron,
# configuración de las 7 igual que antes, recordatorios ausentes, llamadas sin
# sesión rechazadas, protecciones en el código publicado y datos intactos.
source ~/skano_piloto/paquete_cd2/comun_cd.sh; cd "$PKG" || exit 1
TS=$(get RESPALDO); R=$BASE/respaldos/$TS; W=/tmp/post_b; rm -rf $W; mkdir -p $W
log "== VERIFICACIÓN POSTERIOR AL CONJUNTO B (solo lectura) =="
fnlist > $W/fn.txt
log "Functions: $(wc -l < $W/fn.txt) (antes $(get LB_N_FUNC)) | cambiadas: $(diff "$BASE/funciones_antes.txt" $W/fn.txt | grep '^>' | awk '{print $2}' | sort | tr '\n' ' ')| desaparecidas: $(comm -23 <(awk '{print $1}' "$BASE/funciones_antes.txt" | sort) <(awk '{print $1}' $W/fn.txt | sort) | tr '\n' ' ')"
grep -q "^docRemindersDaily" $W/fn.txt && log "ALERTA: docRemindersDaily existe" || log "Recordatorios: docRemindersDaily no existe (desactivados)"
# Configuración de ejecución: igual que antes en las 7 y coherente en las 2 nuevas.
for f in $EXISTENTES $NUEVAS; do
  gcloud functions describe $f --gen2 --region $REG --project $JUD --format=json > $W/$f.json
  python3 - $W/$f.json "$R/fn_$f.json" $f <<'PY' | tee -a "$LOG"
import json,sys,os
def cfg(p):
    d=json.load(open(p)); s=d.get("serviceConfig",{})
    env={k:v for k,v in (s.get("environmentVariables") or {}).items() if k not in ("LOG_EXECUTION_ID",)}
    return {"estado":d.get("state"),"runtime":d["buildConfig"].get("runtime"),"cuenta":s.get("serviceAccountEmail"),"memoria":s.get("availableMemory"),
            "max":s.get("maxInstanceCount"),"ingreso":s.get("ingressSettings"),"secretos":[x.get("secret") for x in s.get("secretEnvironmentVariables") or []],
            "env":env,"invocadores":d.get("labels",{}).get("deployment-callable")}
n=cfg(sys.argv[1]); f=sys.argv[3]
flag="SKANO_DOC_REMINDERS" in n["env"] or any("DETECT" in k for k in n["env"])
if os.path.exists(sys.argv[2]):
    a=cfg(sys.argv[2]); a["estado"]=n["estado"] if a["estado"]=="ACTIVE" else a["estado"]
    dif={k:(a[k],n[k]) for k in a if a[k]!=n[k]}
    print(f"Config {f}: {n['estado']} | {'IGUAL que antes' if not dif else 'DISTINTA: '+json.dumps(dif,ensure_ascii=False)} | variables de recordatorio/detección: {'SÍ' if flag else 'no'}")
else:
    print(f"Config {f} (nueva): {n['estado']} | {n['runtime']} | cuenta {n['cuenta']} | memoria {n['memoria']} | secretos {n['secretos'] or 'ninguno'} | variables de recordatorio/detección: {'SÍ' if flag else 'no'}")
PY
done
# Autenticación: llamadas sin sesión deben ser rechazadas (no ejecutan lógica).
R401=""; for f in $EXISTENTES $NUEVAS; do
  u=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["serviceConfig"]["uri"])' $W/$f.json)
  c=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"data":{}}' "$u"); R401="$R401 $f=$c"
done
log "Llamadas sin sesión (esperado 401):$R401"
# Protecciones en el código publicado (fuente descargada por cd_20 en /tmp/post_<función>).
for f in adminDocumentControl companyDocumentControl adminContractAction adminLegalAction; do
  s=/tmp/post_$f/src; [ -d $s ] || { log "Falta la fuente descargada de $f"; continue; }
  log "Código publicado $f: $(grep -c 'PLATFORM_CONTRACTS_MANAGE' $s/services/doc_control.js) permisos SUPERADMIN en el Control | aprobación exige código: $(grep -c 'confirmation-required' $s/services/contract_docs.js) | subida deja PENDIENTE_REVISION: $(grep -c 'PENDING_REVIEW' $s/services/contract_docs.js) | DETECTION_LEGALLY_ENABLED: $(grep -o 'DETECTION_LEGALLY_ENABLED = [a-z]*' $s/services/notifications.js | head -1)"
done
(cd /tmp/post_adminDocumentControl && ln -sfn $PKG/judicial/functions_judicial/node_modules node_modules && cp -r $PKG/judicial/functions_judicial/test . 2>/dev/null; node --test --test-reporter=tap test/seguridad_aprobacion.test.js 2>&1 | grep -E '^# (tests|pass|fail)' | tr '\n' ' ' | sed 's/^/Pruebas de seguridad sobre el código publicado: /') | tee -a "$LOG"; echo
# Datos: huellas antes/después y banderas de alertas.
(cd judicial/functions_judicial && node ../../instantanea.js "$BASE/instantanea_despues.json") >/dev/null
python3 - "$BASE/instantanea_antes.json" "$BASE/instantanea_despues.json" <<'PY' | tee -a "$LOG"
import json,sys; A=json.load(open(sys.argv[1])); B=json.load(open(sys.argv[2])); a=A["huellas"]; b=B["huellas"]
m=[k for k in a if k in b and a[k]!=b[k]]; n=[k for k in b if k not in a]; d=[k for k in a if k not in b]
print("Datos: iguales", len(a)-len(m)-len(d), "de", len(a), "| modificados", len(m), m[:5], "| nuevos", len(n), n[:5], "| faltan", len(d))
print("Resumen después:", json.dumps(B["resumen"], ensure_ascii=False))
print("Alertas judiciales activas en contratos:", sum(1 for k in B["contratos"] if k["detection_alerts_enabled"]), "| contratos:", [(k["document_status"], k["code"]) for k in B["contratos"]])
PY
python3 hosting/hosting_cd.py plan | grep -E "VERSION_PUBLICADA|CAMBIOS" | sed 's/^/Hosting sin cambios: /' | tee -a "$LOG"
log "VERIFICACION_POSTERIOR_TERMINADA"

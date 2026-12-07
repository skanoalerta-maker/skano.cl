#!/usr/bin/env bash
# SOLO LECTURA en producción. Verifica el respaldo del conjunto A:
# exportación Firestore, copia de las 7 Functions, Hosting, huellas, que nada
# cambió en producción y que la recuperación es viable (restauración de prueba
# en un emulador local de Cloud Shell; no se importa nada en producción).
source ~/skano_piloto/paquete_cd/comun_cd.sh; cd "$PKG" || exit 1
TS=$(get RESPALDO); [ -n "$TS" ] || stop "no hay respaldo registrado"
B=gs://$JUD-respaldos/control_documental; W=/tmp/verif_respaldo; rm -rf $W; mkdir -p $W
log "== VERIFICACIÓN DEL RESPALDO $TS (solo lectura) =="
# 1. Operación de exportación Firestore.
gcloud firestore operations list --project $JUD --format=json > $W/ops.json
python3 - $W/ops.json "$TS" <<'PY' | tee -a "$LOG"
import json,sys; ops=[o for o in json.load(open(sys.argv[1])) if sys.argv[2] in json.dumps(o)]
for o in ops:
    m=o.get("metadata",{}); print("EXPORT", m.get("operationState"), "| inicio", m.get("startTime"), "| fin", m.get("endTime"),
      "| documentos", m.get("progressDocuments",{}).get("completedWork"), "| bytes", m.get("progressBytes",{}).get("completedWork"), "| destino", m.get("outputUriPrefix"))
print("OPERACIONES_ENCONTRADAS", len(ops))
PY
gcloud storage ls -r "$B/firestore/$TS/" > $W/export_ls.txt
log "Archivos de la exportación: $(grep -c . $W/export_ls.txt) | metadatos: $(grep -c overall_export_metadata $W/export_ls.txt) | tamaño: $(gcloud storage du -s "$B/firestore/$TS/" | awk '{print $1}') bytes"
# 2. Paquete de configuración guardado en el bucket (se descarga y se valida).
gcloud storage cp "$B/config/$TS.tgz" $W/ --quiet >/dev/null 2>&1 || stop "no se pudo leer el paquete del bucket"
[ "$(sha256sum $W/$TS.tgz | cut -d' ' -f1)" = "$(get RESPALDO_SHA)" ] && log "Paquete del bucket: sha256 coincide" || stop "sha256 del paquete distinto"
tar -xzf $W/$TS.tgz -C $W && (cd $W/$TS && sha256sum -c MANIFIESTO.sha256 --quiet) && log "MANIFIESTO del respaldo: íntegro ($(grep -c . $W/$TS/MANIFIESTO.sha256) archivos)"
for f in $EXISTENTES; do
  z=$W/$TS/$f.zip; [ -f "$z" ] || stop "falta $f.zip"
  unzip -tq "$z" >/dev/null || stop "$f.zip dañado"
  cmp -s "$z" "$BASE/desplegado/$f.zip" || stop "$f.zip distinto del descargado"
  python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));s=d["buildConfig"]["source"]["storageSource"];print(sys.argv[2],"| zip",sys.argv[3],"| fuente original gs://%s/%s"%(s["bucket"],s["object"]),"| runtime",d["buildConfig"]["runtime"],"| entrada",d["buildConfig"]["entryPoint"])' "$W/$TS/fn_$f.json" "$f" "$(sha256sum "$z" | cut -c1-16)" | tee -a "$LOG"
done
log "Hosting respaldado: $(find $W/$TS/hosting/fa1676bff5e99b06 -type f | wc -l) archivos | $(python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));print(d["version"],len(d["files"]),"rutas")' $W/$TS/hosting/version_publicada.json)"
for x in funciones_antes.txt instantanea_antes.json estado.env; do [ -s "$W/$TS/$x" ] && log "Guardado: $x" || stop "falta $x"; done
# 3. Recuperación viable: código de cada versión publicada instalable y cargable.
for z in $(for f in $EXISTENTES; do sha256sum "$W/$TS/$f.zip" | cut -c1-16; done | sort -u); do
  f=$(for g in $EXISTENTES; do [ "$(sha256sum "$W/$TS/$g.zip" | cut -c1-16)" = "$z" ] && echo $g; done | head -1)
  R=$W/rec_$z; mkdir -p $R && (cd $R && unzip -q "$W/$TS/$f.zip" && { npm ci --no-audit --no-fund --loglevel=error || npm install --no-audit --no-fund --loglevel=error; } >/dev/null 2>&1) || stop "no se pudo instalar $z"
  (cd $R && FIREBASE_CONFIG='{"projectId":"demo-skano-judicial","storageBucket":"demo-skano-judicial.appspot.com"}' GCLOUD_PROJECT=demo-skano-judicial FUNCTIONS_EMULATOR=true node -e 'const m=require("./index.js");const n=Object.keys(m);const want=process.argv[1].split(" ");console.log("RECUPERABLE zip",process.argv[2],"| exportaciones",n.length,"| contiene las 7:",want.every((w)=>n.includes(w)))' "$EXISTENTES" "$z") | tee -a "$LOG"
done
TOKEN=$(gcloud auth print-access-token)
curl -s -H "Authorization: Bearer $TOKEN" "https://firebasehosting.googleapis.com/v1beta1/sites/$JUD/versions/fa1676bff5e99b06" | python3 -c 'import json,sys;d=json.load(sys.stdin);print("Hosting anterior disponible para reversión:",d.get("name","?").split("/")[-1],d.get("status"),"| archivos",d.get("fileCount"))' | tee -a "$LOG"
# 4. Restauración de prueba de la exportación en un emulador local (no en producción).
mkdir -p $W/export && gcloud storage cp -r "$B/firestore/$TS" $W/export/ 2>&1 | tail -2 | tee -a "$LOG"
M=$(find $W/export -name '*.overall_export_metadata' | head -1); [ -n "$M" ] || stop "no se pudo descargar la exportación"
log "Exportación descargada para la prueba: $(find $W/export -type f | wc -l) archivos"
M=$(find $W/export -name '*.overall_export_metadata' | head -1)
JAR=$(ls ~/.cache/firebase/emulators/cloud-firestore-emulator-*.jar | tail -1)
java -jar "$JAR" --host=127.0.0.1 --port=8391 --seed_from_export="$M" > $W/emu.log 2>&1 & EPID=$!
for i in $(seq 1 30); do curl -s 127.0.0.1:8391 >/dev/null && break; sleep 1; done
(cd judicial/functions_judicial && FIRESTORE_EMULATOR_HOST=127.0.0.1:8391 node ../../instantanea.js $W/instantanea_restaurada.json) | sed 's/^/Restauración de prueba: /' | tee -a "$LOG"
kill $EPID 2>/dev/null
# 5. Producción sin cambios: funciones y datos.
fnlist > $W/fn_ahora.txt
cmp -s "$BASE/funciones_antes.txt" $W/fn_ahora.txt && log "Functions: sin cambios ($(wc -l < $W/fn_ahora.txt), mismas fechas de actualización)" || log "Functions: DIFERENTES de la línea base"
(cd judicial/functions_judicial && node ../../instantanea.js $W/instantanea_ahora.json) >/dev/null
python3 - "$BASE/instantanea_antes.json" $W/instantanea_ahora.json $W/instantanea_restaurada.json <<'PY' | tee -a "$LOG"
import json,sys; a,b,r=[json.load(open(p))["huellas"] for p in sys.argv[1:4]]
def cmp(x,y,t):
    m=[k for k in x if k in y and x[k]!=y[k]]; n=[k for k in y if k not in x]; d=[k for k in x if k not in y]
    print(t, "| iguales", len(x)-len(m)-len(d), "de", len(x), "| modificados", len(m), m[:5], "| nuevos", len(n), n[:5], "| faltan", len(d), d[:5])
cmp(a,b,"Producción antes vs ahora")
cmp(b,r,"Producción vs restauración de prueba")
PY
log "VERIFICACION_RESPALDO_TERMINADA $TS"

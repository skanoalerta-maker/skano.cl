#!/usr/bin/env bash
# SOLO LECTURA antes del conjunto C: Functions, respaldo y versión de Hosting.
source ~/skano_piloto/paquete_cd2/comun_cd.sh; cd "$PKG" || exit 1
TS=20261207T211207Z; B=gs://$JUD-respaldos/control_documental; W=/tmp/pre_c; rm -rf $W; mkdir -p $W; OK=1
log "== PRECONDICIONES DEL CONJUNTO C (solo lectura) =="
gcloud functions list --project $JUD --format='value(name.basename(),state)' > $W/estados.txt
log "Functions: $(wc -l < $W/estados.txt) | no activas: $(grep -vc 'ACTIVE$' $W/estados.txt)"
[ "$(wc -l < $W/estados.txt)" = 60 ] && [ "$(grep -vc 'ACTIVE$' $W/estados.txt)" = 0 ] || OK=0
fnlist > $W/fn.txt
cmp -s $W/fn.txt "$BASE/funciones_despues.txt" && log "Functions sin cambios desde el conjunto B (mismas fechas)" || { log "Functions DISTINTAS desde el conjunto B"; OK=0; }
MAL=""; for f in $EXISTENTES $NUEVAS; do
  s=$(gcloud functions describe $f --gen2 --region $REG --project $JUD --format='value(buildConfig.source.storageSource.bucket,buildConfig.source.storageSource.object)')
  set -- $s; mkdir -p $W/$f && gcloud storage cp "gs://$1/$2" $W/$f/s.zip --quiet >/dev/null 2>&1 && (cd $W/$f && unzip -q s.zip)
  d=$(dir_de $f)/functions_judicial
  for x in index.js $(cd $d && find src -type f); do cmp -s "$d/$x" "$W/$f/$x" || MAL="$MAL $f:$x"; done
done
log "Código de las 9 frente al verificado: ${MAL:-IDÉNTICO}"; [ -z "$MAL" ] || OK=0
n=$(gcloud storage ls -r "$B/firestore/$TS/" | grep -c overall_export_metadata)
h=$(gcloud storage cat "$B/config/$TS.tgz" | sha256sum | cut -d' ' -f1)
log "Respaldo $TS: exportación $( [ $n = 1 ] && echo accesible || echo FALTA ) | paquete $( [ "$h" = "$(get RESPALDO_SHA)" ] && echo 'íntegro (sha256 coincide)' || echo DISTINTO )"
[ $n = 1 ] && [ "$h" = "$(get RESPALDO_SHA)" ] || OK=0
v=$(python3 hosting/hosting_cd.py plan | tee $W/plan.txt | awk '/VERSION_PUBLICADA/{print $2}')
log "Hosting publicado: $v (esperado fa1676bff5e99b06) | $(grep CAMBIOS $W/plan.txt)"
[ "$v" = fa1676bff5e99b06 ] && grep -q "CAMBIOS 7 | INESPERADOS 0" $W/plan.txt || OK=0
[ $OK = 1 ] && log "PRECONDICIONES_OK" || log "PRECONDICIONES_FALLIDAS: no publicar"

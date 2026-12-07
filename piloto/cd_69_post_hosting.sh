#!/usr/bin/env bash
# SOLO LECTURA después del conjunto C. No inicia sesión, no llama funciones con
# sesión ni escribe datos. Escribe POST_HOSTING_OK o POST_HOSTING_FALLIDA.
source ~/skano_piloto/paquete_cd2/comun_cd.sh; cd "$PKG" || exit 1
ANT=fa1676bff5e99b06; SITE=https://$JUD.web.app; W=/tmp/post_c; rm -rf $W; mkdir -p $W; OK=1
fail() { log "FALLA: $*"; OK=0; }
log "== VERIFICACIÓN POSTERIOR AL CONJUNTO C (solo lectura) =="
# 1. Versión publicada y archivos que cambiaron respecto de la anterior.
TOKEN=$(gcloud auth print-access-token)
python3 - "$TOKEN" "$JUD" "$ANT" hosting/manifiesto.json <<'PY' | tee $W/version.txt | tee -a "$LOG"
import json,sys,urllib.request
tok,site,ant,man=sys.argv[1:5]; API="https://firebasehosting.googleapis.com/v1beta1/"
def get(u):
    r=urllib.request.Request(API+u,headers={"Authorization":"Bearer "+tok}); return json.load(urllib.request.urlopen(r))
def files(v):
    out,t={},""
    while True:
        r=get(f"{v}/files?pageSize=1000"+(f"&pageToken={t}" if t else "")); out.update({f["path"]:f["hash"] for f in r.get("files",[])}); t=r.get("nextPageToken")
        if not t: return out
ch=get(f"sites/{site}/channels/live"); rel=ch["release"]; v=rel["version"]; vid=v["name"].split("/")[-1]
old=get(f"sites/{site}/versions/{ant}")
a=files(old["name"]); b=files(v["name"])
cambiados=sorted(p for p in b if p in a and a[p]!=b[p]); nuevos=sorted(p for p in b if p not in a); quitados=sorted(p for p in a if p not in b)
esperados=sorted("/"+p for p in json.load(open(man))["nuevo"])
print("VERSION", vid, "| estado", v.get("status"), "| archivos", len(b), "(antes", str(len(a))+")", "| publicada", rel.get("releaseTime","")[:19], "|", rel.get("message",""))
print("CAMBIADOS", " ".join(cambiados)); print("NUEVOS", " ".join(nuevos)); print("QUITADOS", " ".join(quitados) or "ninguno")
print("CONFIG_IGUAL" if json.dumps(v.get("config",{}),sort_keys=True)==json.dumps(old.get("config",{}),sort_keys=True) else "CONFIG_DISTINTA")
print("SOLO_LOS_7" if sorted(cambiados+nuevos)==esperados and not quitados else "ARCHIVOS_INESPERADOS")
PY
grep -q "^VERSION" $W/version.txt && ! grep -q "^VERSION $ANT " $W/version.txt || fail "la versión publicada sigue siendo la anterior o no se pudo leer"
grep -q SOLO_LOS_7 $W/version.txt || fail "cambiaron archivos distintos de los 7"
grep -q CONFIG_IGUAL $W/version.txt || fail "cambió la configuración de Hosting"
# 2. Contenido publicado = archivos verificados.
for p in $(python3 -c 'import json;print(" ".join(json.load(open("hosting/manifiesto.json"))["nuevo"]))'); do
  curl -fsS "$SITE/$p?nc=$RANDOM$RANDOM" -o $W/f 2>/dev/null || { fail "no se pudo leer /$p"; continue; }
  cmp -s $W/f hosting/nuevo/$p && log "  publicado = verificado  /$p" || fail "/$p distinto del verificado"
done
# 3. Rutas, redirecciones y cabeceras de seguridad.
for r in /portal/ /admin/; do c=$(curl -s -o /dev/null -w '%{http_code}' "$SITE$r"); log "Ruta $r: HTTP $c"; [ "$c" = 200 ] || fail "ruta $r"; done
log "Redirección /: $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' $SITE/) | /empresas/portal/: $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' $SITE/empresas/portal/)"
H=$(curl -sI "$SITE/admin/" | tr -d '\r'); for k in Content-Security-Policy X-Frame-Options Strict-Transport-Security X-Robots-Tag; do echo "$H" | grep -qi "^$k:" || fail "falta cabecera $k"; done
log "Cabeceras de seguridad en /admin/: presentes"
# 4. Todas las referencias locales de los 7 archivos existen en el sitio, y sintaxis JS válida.
FALT=""; PREV=""; for p in admin/index.html admin/admin.js admin/admin-control.mjs admin/admin-core.mjs portal/index.html portal/portal.js; do
  d=$(dirname $p)
  for ref in $(grep -oE '(src|href)="[^"#:]+"|from "\./[^"]+"|import\("\./[^"]+"\)' hosting/nuevo/$p | grep -oE '"[^"]+"' | tr -d '"' | grep -v '[${} ]' | sed 's/?.*//' | sort -u); do
    case "$ref" in /*) u="$SITE$ref";; *) u="$SITE/$d/${ref#./}";; esac
    c=$(curl -s -o /dev/null -w '%{http_code}' "$u"); [ "$c" = 200 ] && continue
    if [ -f hosting/anterior/$p ] && grep -qF -- "$ref" hosting/anterior/$p; then PREV="$PREV $u=$c"; else FALT="$FALT $u=$c"; fi
  done
done
log "Referencias locales nuevas (scripts, módulos, estilos): ${FALT:-todas responden 200}${PREV:+ | ya existentes en la versión anterior sin 200:$PREV}"; [ -z "$FALT" ] || fail "referencias rotas"
for p in admin/admin.js admin/admin-control.mjs admin/admin-core.mjs portal/portal.js; do cp hosting/nuevo/$p $W/chk.mjs; node --check $W/chk.mjs 2>/dev/null || fail "sintaxis $p"; done
log "Sintaxis de los módulos publicados: válida"
# 5. Comportamiento visible (texto publicado) y reglas del servidor publicadas.
g() { curl -fsS "$SITE/$1?nc=$RANDOM" | grep -c -- "$2"; }
log "Portal: DE PRUEBA → 'NO APLICAN' $(g portal/portal.js 'NO APLICAN') | 'nunca se presenta como habilitación comercial' $(g portal/portal.js 'nunca se presenta como habilitación comercial') | 'Subir un documento no lo aprueba' $(g portal/portal.js 'Subir un documento no lo aprueba') | tarjeta 'Documentos que te faltan entregar' $(g portal/portal.js 'Documentos que te faltan entregar')"
log "Panel: Control documental $(g admin/admin-control.mjs 'createDocControl') | 'faltan enviar' $(g admin/admin-control.mjs 'faltan enviar') | acciones APROBAR $(g admin/admin.js '"APROBAR"') RECHAZAR $(g admin/admin.js '"RECHAZAR"') 'Solicitar corrección' $(g admin/admin.js 'Solicitar corrección') | DE PRUEBA 'NO APLICAN' $(g admin/admin.js 'NO APLICAN') | sección en index $(g admin/index.html 'admin-control\|control-documental\|Control documental')"
S=/tmp/pre_c/companyUploadSignedContract/src/services; L=/tmp/pre_c/adminLegalAction/src/services
log "Servidor publicado: subida → PENDING_REVIEW $(grep -c 'PENDING_REVIEW' $S/contract_docs.js) | aprobación exige código $(grep -c 'confirmation-required' $S/contract_docs.js) | texto DE PRUEBA 'no aplican' $(grep -c 'no aplican a esta etapa' $L/legal_center.js) | 'no es una habilitación comercial' $(grep -c 'no es una habilitación comercial' $L/legal_center.js) | $(grep -o 'DETECTION_LEGALLY_ENABLED = [a-z]*' $S/notifications.js | head -1)"
# 6. Functions y datos.
fnlist > $W/fn.txt; cmp -s $W/fn.txt "$BASE/funciones_despues.txt" && log "Functions: 60 sin cambios desde el conjunto B" || fail "Functions cambiaron"
grep -q '^docRemindersDaily' $W/fn.txt && fail "existe docRemindersDaily" || log "Recordatorios automáticos: desactivados (docRemindersDaily no existe)"
(cd judicial/functions_judicial && node ../../instantanea.js $W/inst.json) >/dev/null
python3 - "$BASE/respaldos/$(get RESPALDO)/instantanea_antes.json" $W/inst.json <<'PY' | tee $W/datos.txt | tee -a "$LOG"
import json,sys; A=json.load(open(sys.argv[1])); B=json.load(open(sys.argv[2])); a=A["huellas"]; b=B["huellas"]
m=[k for k in a if k in b and a[k]!=b[k]]; n=[k for k in b if k not in a]; d=[k for k in a if k not in b]
print("Datos frente al respaldo: iguales", len(a)-len(m)-len(d), "de", len(a), "| modificados", len(m), m[:5], "| nuevos", len(n), n[:5], "| faltan", len(d))
print("Alertas judiciales activas en contratos:", sum(1 for k in B["contratos"] if k["detection_alerts_enabled"]), "| envíos", B["resumen"].get("enterprise_doc_dispatches"), "| bandeja", B["resumen"].get("enterprise_admin_inbox"))
print("DATOS_INTACTOS" if not m and not d and not n else "DATOS_CON_CAMBIOS")
PY
grep -q DATOS_INTACTOS $W/datos.txt || log "AVISO: hay cambios en datos (pueden ser actividad de usuarios; ver lista)"
[ $OK = 1 ] && log "POST_HOSTING_OK" || log "POST_HOSTING_FALLIDA"

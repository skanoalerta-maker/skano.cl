#!/usr/bin/env bash
# SOLO LECTURA. (1) Cómo guarda hoy la app la evidencia del lector (solo
# patrones agregados de ocr_scans, sin datos personales). (2) Huellas del
# código desplegado de SKANO Empresas para compararlo con la rama.
set -uo pipefail
C=skano-app-e734d; A=$(ls -d ~/skano_auditoria_2026* | grep -v tgz | tail -1)
TOK=$(gcloud auth print-access-token)
curl -s -X POST -H "Authorization: Bearer $TOK" -H "x-goog-user-project: $C" -H "content-type: application/json" \
  "https://firestore.googleapis.com/v1/projects/$C/databases/(default)/documents:runQuery" \
  -d '{"structuredQuery":{"from":[{"collectionId":"ocr_scans"}],"select":{"fields":[{"fieldPath":"full_frame_path"},{"fieldPath":"storage_path"},{"fieldPath":"created_at"},{"fieldPath":"reader_version"},{"fieldPath":"source"}]},"orderBy":[{"field":{"fieldPath":"created_at"},"direction":"DESCENDING"}],"limit":300}}' > "$A/ocr_muestra.json"
python3 - "$A/ocr_muestra.json" <<'PY'
import json,sys,collections
rows=[r["document"]["fields"] for r in json.load(open(sys.argv[1])) if "document" in r]
v=lambda f,k:(f.get(k) or {}).get("stringValue") or (f.get(k) or {}).get("timestampValue") or ""
pat=collections.Counter(); ver=collections.Counter()
for f in rows:
    p=v(f,"full_frame_path") or v(f,"storage_path")
    pat["vacia" if not p else f"niveles={p.count('/')+1}"]+=1
    ver[(v(f,"reader_version") or "?")+"/"+(v(f,"source") or "?")]+=1
print("OCR_MUESTRA", len(rows), "ultima", v(rows[0],"created_at") if rows else "-", "primera_de_muestra", v(rows[-1],"created_at") if rows else "-")
print("OCR_RUTAS", dict(pat)); print("OCR_VERSIONES", dict(ver))
PY
echo "HUELLAS_EMPRESAS"; cut -c1-12,65- "$A/skano-judicial-prd/fuente_companyListAlerts/huellas.txt" | paste -sd' '
echo FIN_A2

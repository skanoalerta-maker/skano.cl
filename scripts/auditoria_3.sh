#!/usr/bin/env bash
# SOLO LECTURA. ¿Se guardan hoy las fotos del lector? Cruza los documentos
# ocr_scans posteriores a la última publicación de reglas de Storage
# (2026-10-17T05:58Z) con la existencia real del archivo (solo metadatos).
set -uo pipefail
C=skano-app-e734d; TOK=$(gcloud auth print-access-token)
curl -s -X POST -H "Authorization: Bearer $TOK" -H "x-goog-user-project: $C" -H "content-type: application/json" \
  "https://firestore.googleapis.com/v1/projects/$C/databases/(default)/documents:runQuery" \
  -d '{"structuredQuery":{"from":[{"collectionId":"ocr_scans"}],"select":{"fields":[{"fieldPath":"full_frame_path"},{"fieldPath":"created_at"}]},"where":{"fieldFilter":{"field":{"fieldPath":"created_at"},"op":"GREATER_THAN","value":{"timestampValue":"2026-10-17T05:58:17Z"}}},"orderBy":[{"field":{"fieldPath":"created_at"},"direction":"DESCENDING"}],"limit":500}}' > ~/ocr_post.json
python3 - <<'PY'
import json,subprocess,collections
rows=[r["document"]["fields"] for r in json.load(open("/home/"+__import__("os").environ["USER"]+"/ocr_post.json")) if "document" in r]
g=lambda f,k:(f.get(k) or {}).get("stringValue") or (f.get(k) or {}).get("timestampValue") or ""
print("OCR_DESPUES_DE_REGLAS", len(rows), "rango", g(rows[-1],"created_at") if rows else "-", "->", g(rows[0],"created_at") if rows else "-")
paths=[g(f,"full_frame_path") for f in rows if g(f,"full_frame_path")]
print("CON_RUTA", len(paths), "VACIOS", len(rows)-len(paths))
ok=0; miss=0
for p in paths[:8]:
    r=subprocess.run(["gcloud","storage","objects","describe",f"gs://skano-app-e734d.firebasestorage.app/{p}","--format=value(size,timeCreated)"],capture_output=True,text=True)
    if r.returncode==0 and r.stdout.strip(): ok+=1
    else: miss+=1
print("MUESTRA_ARCHIVOS existen=",ok,"no_existen=",miss)
PY
echo "OBJETOS_OCR_TOTAL $(gcloud storage ls 'gs://skano-app-e734d.firebasestorage.app/ocr_scans/**' 2>/dev/null | wc -l)"
echo FIN_A3

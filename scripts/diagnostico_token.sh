#!/usr/bin/env bash
# Diagnóstico del formato del secreto SKANO_EMPRESAS_MAIL_TOKEN SIN mostrarlo:
# solo largo, saltos de línea, espacios, comillas y si tiene el prefijo.
gcloud secrets versions access latest --secret SKANO_EMPRESAS_MAIL_TOKEN --project skano-judicial-prd | python3 -c '
import sys,re
t=sys.stdin.read()
core=re.sub(r"(?i)^\s*zoho-enczapikey\s+","",t).strip()
print("largo_total",len(t),"| largo_clave",len(core),"| saltos_de_linea",t.count("\n"),"| espacios_internos",core.count(" "),
      "| comillas",t.count(chr(34))+t.count(chr(39)),"| con_prefijo",bool(re.match(r"(?i)\s*zoho-enczapikey",t)),
      "| caracteres_no_ascii",sum(ord(c)>126 for c in t),"| solo_base64",bool(re.fullmatch(r"[A-Za-z0-9+/=_-]+",core)))'

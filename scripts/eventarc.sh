#!/usr/bin/env bash
# Diagnóstico y corrección del permiso de Eventarc para la función por evento
# mailDispatchOnCreate (Firestore → Functions 2.ª gen). Solo afecta a
# skano-judicial-prd y a cuentas de servicio administradas por Google.
P=skano-judicial-prd
N=$(gcloud projects describe $P --format='value(projectNumber)')
echo "== Error registrado"
grep -hoE '"message": ?"[^"]*(ermission|Eventarc|location|region)[^"]*"' ~/skano_paquete/paquete_docs/nuevo/firebase-debug.log 2>/dev/null | sort -u | tail -4 | cut -c1-300
echo "== Ubicación de Firestore"
gcloud firestore databases describe --database='(default)' --project $P --format='value(locationId)'
echo "== Roles del agente de Eventarc y de Pub/Sub"
gcloud projects get-iam-policy $P --flatten='bindings[].members' --filter="bindings.members:service-$N@gcp-sa-eventarc.iam.gserviceaccount.com OR bindings.members:service-$N@gcp-sa-pubsub.iam.gserviceaccount.com" --format='value(bindings.role,bindings.members)'
if [ "${1:-}" = "aplicar" ]; then
  gcloud beta services identity create --service=eventarc.googleapis.com --project $P >/dev/null 2>&1
  gcloud projects add-iam-policy-binding $P --member="serviceAccount:service-$N@gcp-sa-eventarc.iam.gserviceaccount.com" --role=roles/eventarc.serviceAgent --condition=None >/dev/null && echo "rol eventarc.serviceAgent concedido al agente de Eventarc"
fi

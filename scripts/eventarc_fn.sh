#!/usr/bin/env bash
# Permisos mínimos para que la función por evento mailDispatchOnCreate, que
# corre con la cuenta skano-judicial-fn, reciba eventos de Firestore vía
# Eventarc (lo mismo que Firebase concede a la cuenta predeterminada).
set -euo pipefail
P=skano-judicial-prd
SA="skano-judicial-fn@$P.iam.gserviceaccount.com"
for R in roles/eventarc.eventReceiver roles/run.invoker; do
  gcloud projects add-iam-policy-binding $P --member="serviceAccount:$SA" --role=$R --condition=None >/dev/null && echo "concedido $R a skano-judicial-fn"
done
echo "esperando 60 s para la propagación…"; sleep 60

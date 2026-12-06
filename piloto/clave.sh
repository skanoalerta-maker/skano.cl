#!/usr/bin/env bash
# Cloud Shell (local): crea un par de claves para recibir el paquete cifrado.
# La clave privada nunca sale de Cloud Shell. No toca ningún proyecto.
set -euo pipefail
mkdir -p ~/skano_piloto && chmod 700 ~/skano_piloto
[ -f ~/skano_piloto/recepcion.pem ] || openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out ~/skano_piloto/recepcion.pem 2>/dev/null
chmod 600 ~/skano_piloto/recepcion.pem
clear; openssl pkey -in ~/skano_piloto/recepcion.pem -pubout | grep -v -- '-----' | tr -d '\n'; echo; echo FIN_CLAVE

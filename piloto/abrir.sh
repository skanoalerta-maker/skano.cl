#!/usr/bin/env bash
# Cloud Shell (local): descarga el paquete cifrado, verifica su SHA-256,
# lo descifra con la clave privada local y lo deja en ~/skano_piloto/paquete.
# No toca ningún proyecto. Uso: bash abrir.sh <commit> <sha256>
set -euo pipefail
C=${1:?commit}; WANT=${2:?sha256}; B=~/skano_piloto; U=https://raw.githubusercontent.com/skanoalerta-maker/skano.cl/$C/piloto
cd $B && rm -rf recibido && mkdir recibido && cd recibido
curl -fsSLo paquete.enc $U/paquete.enc && curl -fsSLo clave.enc $U/clave.enc
[ "$(sha256sum paquete.enc | cut -d' ' -f1)" = "$WANT" ] || { echo "DETENIDO: paquete distinto"; exit 1; }
openssl pkeyutl -decrypt -inkey $B/recepcion.pem -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in clave.enc -out k.bin
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:k.bin -in paquete.enc | tar -xz -C $B
shred -u k.bin; rm -rf $B/recibido
D=$(ls -td $B/paquete* | head -1); cd $D && sha256sum -c MANIFIESTO.sha256 --quiet && echo "PAQUETE_OK $(find . -type f | wc -l) archivos"

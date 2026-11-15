#!/bin/sh
# Usado por ssh-add como SSH_ASKPASS: devuelve la passphrase recibida por entorno (solo en memoria).
printf '%s\n' "$SSH_KEY_PASSPHRASE"

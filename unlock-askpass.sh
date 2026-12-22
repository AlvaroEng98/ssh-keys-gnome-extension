#!/bin/sh
# Usado por ssh-add como SSH_ASKPASS: devuelve la passphrase recibida por entorno (solo en memoria).
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 AlvaroEng98
if [ -n "${SSH_KEY_ASKPASS_MARKER:-}" ]; then
    ( set -C; : > "$SSH_KEY_ASKPASS_MARKER" ) 2>/dev/null || exit 1
fi
printf '%s\n' "$SSH_KEY_PASSPHRASE"

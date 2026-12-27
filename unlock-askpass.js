#!/usr/bin/env -S gjs -m
// Usado por ssh-add como SSH_ASKPASS: devuelve la passphrase recibida por entorno (solo en memoria).
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 AlvaroEng98
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import System from 'system';

export const ASKPASS_HELPER = 'unlock-askpass.js';

function main() {
    const marker = GLib.getenv('SSH_KEY_ASKPASS_MARKER');
    if (marker !== null && marker !== '') {
        try {
            const stream = Gio.File.new_for_path(marker).create(Gio.FileCreateFlags.NONE, null);
            stream.close(null);
        } catch (e) {
            System.exit(1);
        }
    }

    const passphrase = GLib.getenv('SSH_KEY_PASSPHRASE');
    if (passphrase === null) {
        System.exit(1);
    }

    print(passphrase);
}

const invocation = System.programPath ?? System.programInvocationName;
if (invocation !== null && GLib.path_get_basename(invocation) === 'unlock-askpass.js')
    main();
